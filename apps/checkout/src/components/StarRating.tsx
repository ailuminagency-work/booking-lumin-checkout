import { StarIcon } from "./Icons";

interface StarRatingProps {
  rating: number;
  count?: number;
  /** compact shows a single star + value, like the result cards in the reference. */
  compact?: boolean;
}

/** Star rating with a screen-reader label; purely presentational. */
export function StarRating({ rating, count, compact = false }: StarRatingProps) {
  const label = `Rated ${rating.toFixed(1)} out of 5${count != null ? ` from ${count} reviews` : ""}`;
  if (compact) {
    return (
      <span className="star-rating compact" role="img" aria-label={label}>
        <StarIcon filled size={13} />
        <span className="star-rating-value">{rating.toFixed(1)}</span>
        {count != null && <span className="star-rating-count">({count})</span>}
      </span>
    );
  }
  return (
    <span className="star-rating" role="img" aria-label={label}>
      <span className="star-rating-stars" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <StarIcon key={i} filled={i < Math.round(rating)} size={14} />
        ))}
      </span>
      <span className="star-rating-value">{rating.toFixed(1)}</span>
      {count != null && <span className="star-rating-count">{count} reviews</span>}
    </span>
  );
}
