import type { QuestionView } from '../src/app/contract.ts';
import { planProblem, sign, type Plan, type Side } from '../src/domain/trade.ts';
import type { PriceLine } from './chart.ts';
import { button, el, percent } from './dom.ts';

const COLORS = { entry: '#f4f4f5', stop: '#fb7185', target: '#34d399' };
type Field = 'limit' | 'stop' | 'target';
const FIELDS: readonly Field[] = ['limit', 'stop', 'target'];

/** The order being prepared. Its three prices can be typed here or dragged on the charts. */
export class OrderForm {
  readonly node = el('div');
  readonly #question: QuestionView;
  readonly #onChange: () => void;
  readonly #inputs = new Map<Field, { input: HTMLInputElement; distance: HTMLOutputElement }>();
  readonly #summary = el('p', { class: 'soft' });
  #plan: Plan | null = null;

  constructor(question: QuestionView, onChange: () => void) {
    this.#question = question;
    this.#onChange = onChange;
  }

  get plan(): Plan | null {
    return this.#plan;
  }

  get problem(): string | null {
    return this.#plan && planProblem(this.#plan, this.#question.price);
  }

  /** Starts from a stop and a target one and a half hourly ranges away: only a first guess to move. */
  choose(side: Side): void {
    const { price, range } = this.#question;
    const away = sign(side) * range * 1.5;
    this.#plan = { side, limit: null, stop: price - away, target: price + away };
    this.#build();
  }

  clear(): void {
    this.#plan = null;
    this.node.replaceChildren();
    this.#onChange();
  }

  set(field: string, price: number): void {
    if (!this.#plan || !FIELDS.includes(field as Field)) return;
    this.#plan = { ...this.#plan, [field]: price };
    this.#refresh();
  }

  lines(): PriceLine[] {
    const plan = this.#plan;
    if (!plan) return [];
    const { price } = this.#question;
    const entry = plan.limit ?? price;
    return [
      {
        id: 'limit',
        price: entry,
        color: COLORS.entry,
        label: `${plan.side === 'long' ? 'Buy' : 'Sell'} ${plan.limit === null ? 'at market' : 'limit'}`,
        draggable: plan.limit !== null,
      },
      {
        id: 'stop',
        price: plan.stop,
        color: COLORS.stop,
        label: `Stop ${percent(plan.stop / entry - 1)}`,
        draggable: true,
      },
      {
        id: 'target',
        price: plan.target,
        color: COLORS.target,
        label: `Target ${percent(plan.target / entry - 1)}`,
        draggable: true,
      },
    ];
  }

  #setLimit(on: boolean): void {
    if (!this.#plan) return;
    const { price, range } = this.#question;
    this.#plan = { ...this.#plan, limit: on ? price - sign(this.#plan.side) * range * 0.5 : null };
    this.#build();
  }

  #build(): void {
    const isLimit = this.#plan?.limit !== null;
    this.#inputs.clear();
    const kind = el(
      'div',
      { class: 'row' },
      button(
        'At market',
        () => {
          this.#setLimit(false);
        },
        { pressed: !isLimit },
      ),
      button(
        'Limit order',
        () => {
          this.#setLimit(true);
        },
        { pressed: isLimit, title: `Waits up to ${this.#question.fillHours} hours at a better price` },
      ),
    );
    const fields = FIELDS.filter((x) => x !== 'limit' || isLimit).map((x) => this.#field(x));
    this.node.replaceChildren(
      el('h3', {}, 'Order (drag the lines on the chart)'),
      kind,
      el('div', {}, ...fields),
      this.#summary,
    );
    fields[0]?.style.setProperty('margin-top', '10px');
    this.#refresh();
  }

  #field(name: Field): HTMLElement {
    const input = el('input');
    // Not a number field: its decimal sign would follow the language of the computer.
    input.inputMode = 'decimal';
    input.addEventListener('change', () => {
      this.set(name, Number(input.value.replace(',', '.')));
    });
    const distance = el('output');
    this.#inputs.set(name, { input, distance });
    const label = el(
      'label',
      { class: 'field' },
      { limit: 'Price', stop: 'Stop', target: 'Target' }[name],
      input,
      distance,
    );
    return label;
  }

  #refresh(): void {
    const plan = this.#plan;
    if (!plan) return;
    const { price, costs } = this.#question;
    const entry = plan.limit ?? price;
    for (const [name, { input, distance }] of this.#inputs) {
      const value = plan[name] ?? price;
      input.value = value.toFixed(2);
      distance.textContent = percent(value / (name === 'limit' ? price : entry) - 1);
    }
    const risk = Math.abs(entry - plan.stop);
    const reward = Math.abs(plan.target - entry) / risk;
    const share = (costs * entry) / risk;
    this.#summary.textContent =
      this.problem ??
      `You risk 1 to win ${reward.toFixed(1)}. At market both ways, costs take ${(share * 100).toFixed(0)}% of the risk.`;
    this.#onChange();
  }
}
