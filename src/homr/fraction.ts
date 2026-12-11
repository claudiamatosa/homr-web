/** Python's fractions.Fraction for the small numbers of note lengths: always in lowest terms, denominator > 0. */
const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

export class Fraction {
  readonly numerator: number;
  readonly denominator: number;

  constructor(numerator: number, denominator = 1) {
    if (denominator === 0) throw new Error('Fraction(numerator, 0)');
    const sign = denominator < 0 ? -1 : 1;
    const d = gcd(numerator, denominator) || 1;
    this.numerator = (sign * numerator) / d;
    this.denominator = (sign * denominator) / d;
  }

  static readonly ZERO = new Fraction(0);
  add = (o: Fraction) =>
    new Fraction(this.numerator * o.denominator + o.numerator * this.denominator, this.denominator * o.denominator);
  sub = (o: Fraction) =>
    new Fraction(this.numerator * o.denominator - o.numerator * this.denominator, this.denominator * o.denominator);
  mul = (o: Fraction) => new Fraction(this.numerator * o.numerator, this.denominator * o.denominator);
  div = (o: Fraction) => new Fraction(this.numerator * o.denominator, this.denominator * o.numerator);
  abs = () => new Fraction(Math.abs(this.numerator), this.denominator);
  compare = (o: Fraction) => this.numerator * o.denominator - o.numerator * this.denominator;
  equals = (o: Fraction) => this.numerator === o.numerator && this.denominator === o.denominator;
  valueOf = () => this.numerator / this.denominator;
  /** As Python prints it, for keys and messages. */
  toString = () => (this.denominator === 1 ? `${this.numerator}` : `${this.numerator}/${this.denominator}`);
}

export const sumFractions = (values: Fraction[]) => values.reduce((a, b) => a.add(b), Fraction.ZERO);
export const maxFraction = (values: Fraction[]) => values.reduce((a, b) => (b.compare(a) > 0 ? b : a));
export const minFraction = (values: Fraction[]) => values.reduce((a, b) => (b.compare(a) < 0 ? b : a));
