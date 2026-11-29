import { decodeFunctionResult, encodeFunctionData, maxUint256, parseAbi, type Hex } from 'viem';
import { z } from 'zod';
import { chainById, type EvmChain } from '../chains.ts';
import { errorText, jsonRpc } from '../http.ts';
import { evmPriceKey, llamaPrices, priceOf } from '../providers/prices.ts';
import { decodeBalance, decodeDecimals, decodeSymbol, endpoints, ERC20_ABI } from '../truth/evm.ts';
import { aggregate3, usable, type Call, type RpcEndpoint } from '../truth/multicall.ts';
import { safely, toUnits } from '../util.ts';

/** Aave v3 Pool proxies (source: Aave address book). A wrong address shows up as an error in the report. */
export const AAVE_V3_POOLS: Record<string, Hex> = {
  ethereum: '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
  arbitrum: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  optimism: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  polygon: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  avalanche: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
  base: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
  bnb: '0x6807dc923806fE8Fd134338EABCA509979a7e0cB',
};

const POOL_ABI = parseAbi([
  'function getUserAccountData(address user) view returns (uint256 totalCollateralBase, uint256 totalDebtBase, uint256 availableBorrowsBase, uint256 currentLiquidationThreshold, uint256 ltv, uint256 healthFactor)',
  'function getReservesList() view returns (address[])',
  'function getUserConfiguration(address user) view returns ((uint256 data))',
  'struct ReserveDataLegacy { uint256 configuration; uint128 liquidityIndex; uint128 currentLiquidityRate; uint128 variableBorrowIndex; uint128 currentVariableBorrowRate; uint128 currentStableBorrowRate; uint40 lastUpdateTimestamp; uint16 id; address aTokenAddress; address stableDebtTokenAddress; address variableDebtTokenAddress; address interestRateStrategyAddress; uint128 accruedToTreasury; uint128 unbacked; uint128 isolationModeTotalDebt; }',
  'function getReserveData(address asset) view returns (ReserveDataLegacy)',
]);

/** Aave v3 "base currency" is USD with 8 decimals; health factor has 18. */
const BASE_DECIMALS = 1e8;
const HF_DECIMALS = 1e18;

export interface AaveReserve {
  asset: string;
  symbol: string | undefined;
  decimals: number | undefined;
  supplied: bigint;
  debt: bigint;
  /** Whether the user enabled this supply as collateral (only then it counts in the health factor). */
  usedAsCollateral: boolean;
  suppliedUsd: number | undefined;
  debtUsd: number | undefined;
}

export interface AaveAccount {
  chain: string;
  rpc: string;
  collateralUsd: number;
  debtUsd: number;
  availableBorrowUsd: number;
  ltvPercent: number;
  liquidationThresholdPercent: number;
  /** `undefined` means no debt: the position cannot be liquidated. */
  healthFactor: number | undefined;
  reserves: AaveReserve[];
}

export interface AaveResult {
  accounts: AaveAccount[];
  errors: string[];
}

interface ReserveRef {
  asset: Hex;
  id: number;
  aToken: Hex;
  variableDebt: Hex;
}

export async function readAave(owner: string): Promise<AaveResult> {
  const result: AaveResult = { accounts: [], errors: [] };
  for (const [chainId, pool] of Object.entries(AAVE_V3_POOLS)) {
    const chain = chainById(chainId);
    if (!chain) continue;
    try {
      const account = await readChain(owner as Hex, chain, pool);
      if (account.reserves.length > 0 || account.debtUsd > 0) result.accounts.push(account);
    } catch (error) {
      result.errors.push(`${chainId}: ${errorText(error)}`);
    }
  }
  await addPrices(result);
  return result;
}

async function readChain(owner: Hex, chain: EvmChain, pool: Hex): Promise<AaveAccount> {
  const failures: string[] = [];
  for (const endpoint of endpoints(chain)) {
    try {
      return await readWith(endpoint, owner, chain, pool);
    } catch (error) {
      failures.push(`${endpoint.provider}: ${errorText(error)}`);
    }
  }
  throw new Error(failures.join(' | ') || 'nessun RPC configurato');
}

async function ethCall(endpoint: RpcEndpoint, to: Hex, data: Hex): Promise<Hex> {
  return z.string().parse(await jsonRpc(endpoint.provider, endpoint.url, 'eth_call', [{ to, data }, 'latest'])) as Hex;
}

async function readWith(endpoint: RpcEndpoint, owner: Hex, chain: EvmChain, pool: Hex): Promise<AaveAccount> {
  const accountData = decodeFunctionResult({
    abi: POOL_ABI,
    functionName: 'getUserAccountData',
    data: await ethCall(endpoint, pool, encodeFunctionData({ abi: POOL_ABI, functionName: 'getUserAccountData', args: [owner] })),
  });
  const assets = decodeFunctionResult({
    abi: POOL_ABI,
    functionName: 'getReservesList',
    data: await ethCall(endpoint, pool, encodeFunctionData({ abi: POOL_ABI, functionName: 'getReservesList' })),
  });
  const config = decodeFunctionResult({
    abi: POOL_ABI,
    functionName: 'getUserConfiguration',
    data: await ethCall(endpoint, pool, encodeFunctionData({ abi: POOL_ABI, functionName: 'getUserConfiguration', args: [owner] })),
  });
  const refs = await readReserveRefs(endpoint, chain, pool, assets);
  const reserves = await readUserReserves(endpoint, chain, owner, refs, config.data);
  return { ...toAccount(chain.id, endpoint.provider, accountData), reserves };
}

async function readReserveRefs(endpoint: RpcEndpoint, chain: EvmChain, pool: Hex, assets: readonly Hex[]): Promise<ReserveRef[]> {
  const calls: Call[] = assets.map((asset) => ({
    target: pool,
    callData: encodeFunctionData({ abi: POOL_ABI, functionName: 'getReserveData', args: [asset] }),
  }));
  const results = await aggregate3(endpoint, chain.multicall, calls);
  return assets.flatMap((asset, i) => {
    const data = usable(results[i]);
    const reserve = data ? safely(() => decodeFunctionResult({ abi: POOL_ABI, functionName: 'getReserveData', data })) : undefined;
    return reserve ? [{ asset, id: reserve.id, aToken: reserve.aTokenAddress, variableDebt: reserve.variableDebtTokenAddress }] : [];
  });
}

async function readUserReserves(
  endpoint: RpcEndpoint,
  chain: EvmChain,
  owner: Hex,
  refs: readonly ReserveRef[],
  userConfig: bigint,
): Promise<AaveReserve[]> {
  const balanceOf = (token: Hex): Call => ({
    target: token,
    callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'balanceOf', args: [owner] }),
  });
  const calls = refs.flatMap((r) => [
    balanceOf(r.aToken),
    balanceOf(r.variableDebt),
    { target: r.asset, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'decimals' }) },
    { target: r.asset, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'symbol' }) },
  ]);
  const results = await aggregate3(endpoint, chain.multicall, calls);
  return refs.flatMap((ref, i) => {
    const supplied = decodeBalance(results[4 * i]) ?? 0n;
    const debt = decodeBalance(results[4 * i + 1]) ?? 0n;
    if (supplied === 0n && debt === 0n) return [];
    return [{
      asset: ref.asset.toLowerCase(),
      symbol: decodeSymbol(results[4 * i + 3]),
      decimals: decodeDecimals(results[4 * i + 2]),
      supplied,
      debt,
      usedAsCollateral: ((userConfig >> BigInt(2 * ref.id + 1)) & 1n) === 1n,
      suppliedUsd: undefined,
      debtUsd: undefined,
    }];
  });
}

function toAccount(
  chain: string,
  rpc: string,
  values: readonly [bigint, bigint, bigint, bigint, bigint, bigint],
): Omit<AaveAccount, 'reserves'> {
  const [collateral, debt, available, liquidationThreshold, ltv, healthFactor] = values;
  return {
    chain,
    rpc,
    collateralUsd: Number(collateral) / BASE_DECIMALS,
    debtUsd: Number(debt) / BASE_DECIMALS,
    availableBorrowUsd: Number(available) / BASE_DECIMALS,
    ltvPercent: Number(ltv) / 100,
    liquidationThresholdPercent: Number(liquidationThreshold) / 100,
    healthFactor: healthFactor === maxUint256 ? undefined : Number(healthFactor) / HF_DECIMALS,
  };
}

async function addPrices(result: AaveResult): Promise<void> {
  const keyOf = (account: AaveAccount, reserve: AaveReserve): string =>
    evmPriceKey(chainById(account.chain) as EvmChain, reserve.asset);
  const keys = result.accounts.flatMap((a) => a.reserves.map((r) => keyOf(a, r)));
  if (keys.length === 0) return;
  const book = await llamaPrices(keys);
  result.errors.push(...book.errors);
  for (const account of result.accounts) {
    for (const reserve of account.reserves) {
      const price = priceOf(book, keyOf(account, reserve));
      if (price === undefined || reserve.decimals === undefined) continue;
      reserve.suppliedUsd = toUnits(reserve.supplied, reserve.decimals) * price;
      reserve.debtUsd = toUnits(reserve.debt, reserve.decimals) * price;
    }
  }
}
