import { z } from 'zod';
import { DuplicateIndicatorError, InvalidIndicatorParamsError, UnknownIndicatorError } from '../errors.ts';
import { bollinger, donchian } from './bands.ts';
import { bindIndicator, type Indicator, type IndicatorDefinition } from './indicator.ts';
import { ema, sma, volumeSma, wma } from './moving-averages.ts';
import { macd, roc, rsi } from './oscillators.ts';
import { swingLevels } from './swing-levels.ts';
import { atr, supertrend } from './volatility.ts';
import { vwap } from './vwap.ts';

/** How a strategy definition names an indicator: its type and its parameters (defaults fill the rest). */
export interface IndicatorSpec {
  readonly type: string;
  readonly params?: unknown;
}

interface Entry {
  readonly outputs: readonly string[];
  create(params: unknown): Indicator;
}

/**
 * The extensible registry of indicators (ADR 0040): a new indicator is a definition with its tests,
 * registered here, with nothing else to change.
 */
export class IndicatorRegistry {
  readonly #entries = new Map<string, Entry>();

  register<P, S, O extends string>(definition: IndicatorDefinition<P, S, O>): this {
    if (this.#entries.has(definition.type)) {
      throw new DuplicateIndicatorError(`Indicator "${definition.type}" is already registered`);
    }
    this.#entries.set(definition.type, {
      outputs: definition.outputs,
      create: (raw) => {
        const parsed = definition.params.safeParse(raw ?? {});
        if (!parsed.success) {
          throw new InvalidIndicatorParamsError(
            `Invalid parameters for indicator "${definition.type}": ${z.prettifyError(parsed.error)}`,
          );
        }
        return bindIndicator(definition, parsed.data);
      },
    });
    return this;
  }

  types(): string[] {
    return [...this.#entries.keys()];
  }

  /** The outputs an indicator type gives, for checking a strategy's references before it runs. */
  outputs(type: string): readonly string[] {
    return this.#entry(type).outputs;
  }

  create(spec: IndicatorSpec): Indicator {
    return this.#entry(spec.type).create(spec.params);
  }

  #entry(type: string): Entry {
    const entry = this.#entries.get(type);
    if (entry === undefined) throw new UnknownIndicatorError(`Unknown indicator "${type}"`);
    return entry;
  }
}

/** The registry with every indicator of Agents 4. */
export function defaultIndicators(): IndicatorRegistry {
  return new IndicatorRegistry()
    .register(sma)
    .register(ema)
    .register(wma)
    .register(rsi)
    .register(macd)
    .register(bollinger)
    .register(atr)
    .register(donchian)
    .register(supertrend)
    .register(vwap)
    .register(roc)
    .register(volumeSma)
    .register(swingLevels);
}
