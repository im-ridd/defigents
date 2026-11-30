import type { ChainId, ChainScopedProvider } from '@defigents/core';
import { ProviderConfigError } from './errors.ts';

/**
 * Which adapters to use for one capability and in which order (ADR 0002, ADR 0005).
 * `byChain` overrides `order` for specific chains. Adapters not listed are never used.
 */
export interface RegistryConfig {
  readonly order: readonly string[];
  readonly byChain?: Readonly<Record<string, readonly string[]>> | undefined;
}

export class ProviderRegistry<P extends ChainScopedProvider> {
  readonly capability: string;
  readonly #adapters: ReadonlyMap<string, P>;
  readonly #config: RegistryConfig;

  constructor(capability: string, adapters: readonly P[], config: RegistryConfig) {
    this.capability = capability;
    this.#adapters = new Map(adapters.map((adapter) => [adapter.id, adapter]));
    if (this.#adapters.size !== adapters.length) {
      throw new ProviderConfigError(`${capability}: id di adapter duplicati`);
    }
    const listed = [...config.order, ...Object.values(config.byChain ?? {}).flat()];
    const unknown = listed.filter((id) => !this.#adapters.has(id));
    if (unknown.length > 0) {
      throw new ProviderConfigError(`${capability}: adapter sconosciuti nella configurazione: ${unknown.join(', ')}`);
    }
    this.#config = config;
  }

  /** Adapters to try for `chain`, in order, keeping only those that support it. */
  candidates(chain: ChainId): P[] {
    const ids = this.#config.byChain?.[chain] ?? this.#config.order;
    return ids
      .map((id) => this.#adapters.get(id))
      .filter((adapter): adapter is P => adapter?.supportsChain(chain) === true);
  }
}
