import { money, type Money, type PriceLine } from "@lumin/contracts";
import { display } from "../lib/i18n";

/**
 * A line's contribution to the subtotal. The pricing engine stores the UNIT
 * price in `amount` and the count in `quantity` (Σ amount × quantity is the
 * subtotal), so a line shown with "× 3" must show three times its unit price.
 * Integer minor units in the line's own currency; never a float.
 */
export function lineTotal(line: PriceLine): Money {
  const amount = line.amount.amount * line.quantity;
  if (!Number.isSafeInteger(amount)) throw new RangeError("price line total is out of range");
  return money(amount, line.amount.currency);
}

/**
 * The itemised lines of a price breakdown. Each line shows its extended amount
 * on the right, so the lines add up to the subtotal printed under them; a line
 * with a quantity names it next to the unit price ("3 × $2.00").
 */
export function PriceLineList({ lines }: { lines: readonly PriceLine[] }) {
  return (
    <ul className="price-lines">
      {lines.map((line, i) => (
        <li key={`${line.code}-${i}`} className="price-line">
          <span>
            {line.label}
            {line.quantity > 1 && (
              <span className="muted">
                {" "}
                {line.quantity} × {display.money(line.amount)}
              </span>
            )}
          </span>
          <span className="price-line-amount">{display.money(lineTotal(line))}</span>
        </li>
      ))}
    </ul>
  );
}
