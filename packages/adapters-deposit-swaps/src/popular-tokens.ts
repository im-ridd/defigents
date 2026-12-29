/**
 * Tokens people look for that no list of Relay's names (docs/piani/fase-swap-4.md, S-4d): chosen by hand, each
 * contract checked on CoinGecko and on Relay on 2026-12-29. By Relay's number of the network, with the symbol we show.
 * Each was priced too: those Relay does not buy, or that lose 5% or more on a hundred dollars, are left to the search.
 */
export const POPULAR_TOKENS: ReadonlyMap<number, Readonly<Record<string, string>>> = new Map([
  // Ethereum
  [
    1,
    {
      WBTC: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',
      cbBTC: '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf',
      LINK: '0x514910771af9ca656af840dff83e8264ecf986ca',
      UNI: '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984',
      AAVE: '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
      PEPE: '0x6982508145454ce325ddbe47a25d4ec3d2311933',
      SHIB: '0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce',
      wstETH: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0',
      stETH: '0xae7ab96520de3a18e5e111b5eaab095312d7fe84',
      LDO: '0x5a98fcbea516cf06857215779fd812ca3bef1b32',
      ENA: '0x57e114b691db790c35207b2e685d4a43181e6061',
      ONDO: '0xfaba6f8e4a5e8ab82f62fe7c39859fa577269be3',
      PENDLE: '0x808507121b80c02388fad14726482e061b8da827',
      CRV: '0xd533a949740bb3306d119cc777fa900ba034cd52',
      MKR: '0x9f8f72aa9304c8b593d555f12ef6589cc3a579a2',
      SKY: '0x56072c95faa701256059aa122697b133aded9279',
      ENS: '0xc18360217d8f7ab5e7c516566761ea12ce7f9d72',
      USDS: '0xdc035d45d973e3ec169d2276ddab16f1e407384f',
      MORPHO: '0x58d97b57bb95320f9a05dc918aef65434969c2b2',
      COMP: '0xc00e94cb662c3520282e6f5717214004a7f26888',
      ETHFI: '0xfe0c30065b384f05761f15d0cc899d4f9f9cc0eb',
      EURC: '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c',
      weETH: '0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee',
    },
  ],
  // Arbitrum
  [
    42_161,
    {
      cbBTC: '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf',
      ARB: '0x912ce59144191c1204e64559fe8253a0e49e6548',
      LINK: '0xf97f4df75117a78c1a5a0dbb814af92458539fb4',
      UNI: '0xfa7f8980b0f1e64a2062791cc3b0871572f1f7f0',
      AAVE: '0xba5ddd1f9d7f570dc94a51479a000e3bce967196',
      PENDLE: '0x0c880f6761f1af8d9aa9c466984b80dab9a8c9e8',
      GMX: '0xfc5a1a6eb076a2c7ad06ed22c90d7e710e35ad0a',
      CRV: '0x11cdb42b0eb46d95f990bedd4695a6e3fa034978',
      LDO: '0x13ad51ed4f1b7e9dc168d8a00cb3f4ddd85efa60',
      PEPE: '0x25d887ce7a35172c62febfd67a1856f20faebb00',
      GRT: '0x9623063377ad1b27544c965ccd7342f7ea7e88c7',
      ETHFI: '0x7189fb5b6504bbff6a852b13b7b82a3c118fdc27',
      WBTC: '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f',
      wstETH: '0x5979d7b546e38e414f7e9822514be443a4800529',
      DAI: '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1',
      weETH: '0x35751007a407ca6feffe80b3cb397736d2cf4dbe',
    },
  ],
  // Base
  [
    8453,
    {
      cbBTC: '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf',
      WBTC: '0x0555e30da8f98308edb960aa94c0db47230d2b9c',
      AERO: '0x940181a94a35a4569e4529a3cdfb74e38fd98631',
      VIRTUAL: '0x0b3e328455c4059eeb9e3f84b5543f74e24e7e1b',
      BRETT: '0x532f27101965dd16442e59d40670faf5ebb142e4',
      MORPHO: '0xbaa5cc21fd487b8fcc2f632f3f4e8d37262a0842',
      cbETH: '0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22',
      EURC: '0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42',
      LINK: '0x88fb150bdc53a65fe94dea0c9ba0a6daf8c6e196',
      AAVE: '0x63706e401c06ac8513145b7687a14804d17f814b',
      ZORA: '0x1111111111166b7fe7bd91427724b487980afc69',
      TOSHI: '0xac1bd2486aaf3b5c0fc3fd868558b082a531b2b4',
      USDS: '0x820c137fa70c8691f0e44dc420a5e53c168921dc',
      weETH: '0x04c0599ae5a44757c0af6f9ec3b93da8976c150a',
      wstETH: '0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452',
      DAI: '0x50c5725949a6f0c72e6c4a641f24049a917db0cb',
    },
  ],
  // Optimism
  [
    10,
    {
      WBTC: '0x68f180fcce6836688e9084f035309e29bf0a2095',
      AAVE: '0x76fb31fb4af56892a25e32cfc43de717950c9278',
      VELO: '0x9560e827af36c94d2ac33a39bce1fe78631088db',
      WLD: '0xdc6ff44d5d932cbd77b52e5612ba0529dc6226f1',
      wstETH: '0x1f32b1c2345538c0c6f582fcb022739c4a194ebb',
      DAI: '0xda10009cbd5d07dd0cecc66161fc93d7c9000da1',
    },
  ],
  // Polygon
  [
    137,
    {
      LINK: '0x53e0bca35ec356bd5dddfebbd1fc0fd03fabad39',
      AAVE: '0xd6df932a45c0f255f85145f286ea0b292b21c90b',
      CRV: '0x172370d5cd63279efa6d502dab29171933a610af',
      WBTC: '0x1bfd67037b42cf73acf2047067bd4f2c47d9bfd6',
      WETH: '0x7ceb23fd6bc0add59e62ac25578270cff1b9f619',
      DAI: '0x8f3cf7ad23cd3cadbd9735aff958023239c6a063',
    },
  ],
  // BNB Chain
  [
    56,
    {
      BTCB: '0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c',
      CAKE: '0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82',
      LINK: '0xf8a0bf9cf54bb92f17374d9e9a321e6a111a51bd',
      AAVE: '0xfb6115445bff7b52feb98650c87f44907e58f802',
      ASTER: '0x000ae314e2a2172a039b26378814c252734f556a',
      ETH: '0x2170ed0880ac9a755fd29b2688956bd959f933f8',
    },
  ],
  // Avalanche
  [
    43_114,
    {
      'BTC.b': '0x152b9d0fdc40c096757f570a51e494bd4b943e50',
      'LINK.e': '0x5947bb275c521040051d82396192181b413227a3',
      'AAVE.e': '0x63a72806098bd3d9520cc43356dd78afe5d386d9',
      JOE: '0x6e84a6216ea6dacc71ee8e6b0a5b7322eebc0fdd',
      sAVAX: '0x2b2c81e08f1af8835a78bb2a90ae924ace0ea4be',
      'WETH.e': '0x49d5c2bdffac6ce2bfdb6640f4f80f226bc10bab',
    },
  ],
  // Solana
  [
    792_703_809,
    {
      JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
      BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
      PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
      RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
      cbBTC: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij',
      JitoSOL: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
      mSOL: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
      PENGU: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
      TRUMP: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN',
      PUMP: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn',
      HNT: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',
      RENDER: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',
      ORCA: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
      KMNO: 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS',
      Fartcoin: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
      EURC: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
      jupSOL: 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',
      WBTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
    },
  ],
]);
