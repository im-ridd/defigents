import type { OutcomeView, QuestionView } from '../src/app/contract.ts';
import { api } from './api.ts';
import { ChartPanel } from './chart-panel.ts';
import type { PriceLine } from './chart.ts';
import { button, duration, el, percent, signed, tone } from './dom.ts';
import { OrderForm } from './order-form.ts';

const LEVEL = '#a78bfa';
const WAITS = [5, 15, 60, 240];

/** What the rest of the page offers to a question. */
export interface Shell {
  /** Runs a call to the server, one at a time, and shows its error if it fails. */
  readonly run: (work: () => Promise<void>) => void;
  readonly showQuestion: (deck: string) => Promise<void>;
  readonly progress: (question: QuestionView, answered: number) => void;
}

/** One question: two charts of the same moment, the order, then what happened. */
export class QuestionPage {
  readonly node: HTMLElement;
  readonly #shell: Shell;
  readonly #panel = el('aside', { class: 'panel' });
  readonly #left: ChartPanel;
  readonly #right: ChartPanel;
  readonly #reasons = new Set<string>();
  readonly #note = el('input');
  readonly #place = button(
    'Place the trade',
    () => {
      this.#answer();
    },
    { class: 'main' },
  );
  #question: QuestionView;
  #form: OrderForm;
  #levels: number[] = [];
  #outcome: OutcomeView | null = null;

  constructor(question: QuestionView, shell: Shell) {
    this.#question = question;
    this.#shell = shell;
    const events = {
      onPick: (price: number): void => {
        this.#toggleLevel(price);
      },
      onDrag: (id: string, price: number): void => {
        this.#form.set(id, price);
      },
    };
    this.#left = new ChartPanel(question.charts, '4h', events);
    this.#right = new ChartPanel(question.charts, '15m', events);
    this.#form = this.#newForm();
    this.#note.placeholder = 'Or in your own words';
    this.#note.maxLength = 300;
    this.#note.addEventListener('input', () => {
      this.#refresh();
    });
    this.node = el('div', { class: 'test' }, this.#left.node, this.#right.node, this.#panel);
    this.#drawPanel();
  }

  /** Only keys that can be undone: passing and waiting need a click. */
  key(key: string): void {
    if (this.#outcome) {
      if (key === 'n') this.#next();
      return;
    }
    if (key === 'l') this.#choose('long');
    if (key === 's') this.#choose('short');
  }

  #newForm(): OrderForm {
    return new OrderForm(this.#question, () => {
      this.#refresh();
    });
  }

  #choose(side: 'long' | 'short'): void {
    // The same button again takes the order away.
    if (this.#form.plan?.side === side) this.#form.clear();
    else this.#form.choose(side);
    this.#drawPanel();
  }

  /** A click draws a support or a resistance; a click on it takes it away. */
  #toggleLevel(price: number): void {
    if (this.#outcome) return;
    const near = this.#levels.find((x) => Math.abs(x - price) < this.#question.range * 0.15);
    this.#levels = near === undefined ? [...this.#levels, price] : this.#levels.filter((x) => x !== near);
    this.#refresh();
  }

  #lines(): PriceLine[] {
    const levels = this.#levels.map((price) => ({ id: 'level', price, color: LEVEL, label: '', draggable: false }));
    const orders = this.#form.lines().map((x) => (this.#outcome ? { ...x, draggable: false } : x));
    return [...levels, ...orders];
  }

  #refresh(): void {
    for (const chart of [this.#left, this.#right]) chart.setLines(this.#lines());
    const hasReason = this.#reasons.size > 0 || this.#note.value.trim() !== '';
    this.#place.disabled = !this.#form.plan || this.#form.problem !== null || !hasReason;
    this.#place.textContent = hasReason ? 'Place the trade' : 'Pick a reason first';
  }

  #drawPanel(): void {
    const { plan } = this.#form;
    this.#panel.replaceChildren(
      el('p', { class: 'soft' }, this.#question.deck.question),
      el(
        'div',
        { class: 'row' },
        button(
          'Long',
          () => {
            this.#choose('long');
          },
          { class: 'long', pressed: plan?.side === 'long', title: 'Key L' },
        ),
        button(
          'Short',
          () => {
            this.#choose('short');
          },
          { class: 'short', pressed: plan?.side === 'short', title: 'Key S' },
        ),
        button('Pass', () => {
          this.#pass();
        }),
      ),
      ...(plan ? [this.#form.node, this.#reasonsNode(), this.#place] : [this.#waitNode()]),
      el(
        'p',
        { class: 'soft' },
        'Click on a chart to draw a support or a resistance, click it again to remove it. Yellow is the 50 candle average, blue the 200.',
      ),
    );
    this.#refresh();
  }

  #waitNode(): HTMLElement {
    const { waitedMinutes, waitLeftMinutes } = this.#question;
    const waits = WAITS.map((minutes) =>
      button(
        duration(minutes),
        () => {
          this.#wait(minutes);
        },
        { disabled: minutes > waitLeftMinutes },
      ),
    );
    const said =
      waitedMinutes === 0
        ? 'Not sure yet? Let time go by'
        : `Watched for ${duration(waitedMinutes)}, ${duration(waitLeftMinutes)} left`;
    return el('div', {}, el('h3', {}, said), el('div', { class: 'row' }, ...waits));
  }

  #reasonsNode(): HTMLElement {
    const chips = this.#question.reasons.map((reason) => {
      const chip = button(
        reason,
        () => {
          if (!this.#reasons.delete(reason)) this.#reasons.add(reason);
          chip.setAttribute('aria-pressed', String(this.#reasons.has(reason)));
          this.#refresh();
        },
        { pressed: this.#reasons.has(reason) },
      );
      return chip;
    });
    this.#note.setAttribute('aria-label', 'Reason in your own words');
    return el(
      'div',
      {},
      el('h3', {}, 'Why?'),
      el('div', { class: 'chips' }, ...chips),
      el('div', { class: 'row' }, this.#note),
    );
  }

  #wait(minutes: number): void {
    if (this.#form.plan || minutes > this.#question.waitLeftMinutes) return;
    this.#shell.run(async () => {
      const next = await api.wait(this.#question.deck.id, this.#question.number, minutes);
      if (next.finished) return;
      this.#question = next;
      this.#form = this.#newForm();
      for (const chart of [this.#left, this.#right]) chart.setCharts(next.charts);
      this.#drawPanel();
    });
  }

  #pass(): void {
    this.#form.clear();
    this.#answer();
  }

  #answer(): void {
    const { deck, number } = this.#question;
    const answer = {
      question: number,
      plan: this.#form.plan,
      reasons: this.#form.plan ? [...this.#reasons] : [],
      note: this.#note.value.trim(),
      levels: this.#levels,
    };
    this.#shell.run(async () => {
      this.#outcome = await api.answer(deck.id, answer);
      this.#shell.progress(this.#question, number + 1);
      for (const chart of [this.#left, this.#right]) {
        chart.setCharts(this.#outcome.charts);
        chart.setMark(this.#outcome.trade);
      }
      this.#refresh();
      this.#panel.replaceChildren(
        ...this.#outcomeNodes(this.#outcome),
        button(
          'Next question',
          () => {
            this.#next();
          },
          { class: 'main', title: 'Key N' },
        ),
      );
    });
  }

  #outcomeNodes({ status, trade }: OutcomeView): HTMLElement[] {
    if (status === 'passed')
      return [
        el('div', { class: 'big' }, 'Passed'),
        el('p', { class: 'soft' }, `The charts show the next ${this.#question.holdHours} hours.`),
      ];
    if (!trade)
      return [
        el('div', { class: 'big' }, 'Never filled'),
        el(
          'p',
          { class: 'soft' },
          `The price did not reach your limit order in ${this.#question.fillHours} hours. It does not count as a trade.`,
        ),
      ];
    const ended = {
      stop: 'Stopped out',
      target: 'Target reached',
      time: `Closed after ${this.#question.holdHours} hours`,
    }[trade.reason];
    return [
      el('div', { class: `big ${tone(trade.risks)}` }, `${signed(trade.risks)} R`),
      el(
        'p',
        {},
        `${ended}, ${duration(trade.exitMinutes - trade.entryMinutes)} after the entry. ${percent(trade.net)} on the position, costs included.`,
      ),
      el('p', { class: 'soft' }, '1 R is what you were ready to lose: +2 R means you won twice that.'),
    ];
  }

  #next(): void {
    this.#shell.run(() => this.#shell.showQuestion(this.#question.deck.id));
  }
}
