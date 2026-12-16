/**
 * Demo presentation data for the sample catalog — photos, ratings, tags and a
 * couple of reviews per service. This is showcase content for the demo tenant
 * only: it never feeds pricing, availability or booking. A real tenant's
 * presentation would come from its own catalog/media records.
 */
import { carDetailingService, cartService, configurableService, simpleService, tentRentalService } from "./demoTenant";
import consultationImage from "../assets/services/consultation.jpg";
import pickupImage from "../assets/services/pickup.jpg";
import cleaningImage from "../assets/services/cleaning.jpg";
import detailingImage from "../assets/services/detailing.jpg";
import tentImage from "../assets/services/tent.jpg";

export interface ServiceReview {
  author: string;
  date: string;
  rating: number;
  text: string;
}

export interface ServiceShowcase {
  image: string;
  rating: number;
  reviewCount: number;
  tags: string[];
  highlights: string[];
  reviews: ServiceReview[];
}

const showcase: Record<string, ServiceShowcase> = {
  [simpleService.id]: {
    image: consultationImage,
    rating: 4.9,
    reviewCount: 214,
    tags: ["1:1 session", "Video or studio", "Action plan"],
    highlights: ["Certified specialist", "Written action plan", "Free rescheduling"],
    reviews: [
      {
        author: "Maya R.",
        date: "Nov 2026",
        rating: 5,
        text: "Clear, practical advice and a written plan I could actually follow. The hour flew by.",
      },
      {
        author: "Daniel K.",
        date: "Oct 2026",
        rating: 5,
        text: "Booked the same day and joined from my office. Exactly what I needed before a launch.",
      },
    ],
  },
  [cartService.id]: {
    image: pickupImage,
    rating: 4.7,
    reviewCount: 168,
    tags: ["Same-day", "Curbside", "Insured"],
    highlights: ["Text updates on arrival", "Blankets & straps included", "Two-person crew"],
    reviews: [
      {
        author: "Priya S.",
        date: "Nov 2026",
        rating: 5,
        text: "They collected a sofa and three boxes in under an hour. Careful, friendly and on time.",
      },
      {
        author: "Tom B.",
        date: "Oct 2026",
        rating: 4,
        text: "Easy to book and the crew kept me posted the whole way. Would use again.",
      },
    ],
  },
  [configurableService.id]: {
    image: cleaningImage,
    rating: 4.8,
    reviewCount: 302,
    tags: ["Eco products", "Satisfaction promise", "Same-week"],
    highlights: ["Plant-based supplies", "Insured, vetted team", "Same-week availability"],
    reviews: [
      {
        author: "Elena V.",
        date: "Dec 2026",
        rating: 5,
        text: "The flat looked brand new. They even detailed the skirting boards and the oven.",
      },
      {
        author: "Marcus J.",
        date: "Nov 2026",
        rating: 5,
        text: "Booked the deep clean before moving out and got the full deposit back.",
      },
    ],
  },
  [carDetailingService.id]: {
    image: detailingImage,
    rating: 4.9,
    reviewCount: 441,
    tags: ["Studio bay", "Premium finish", "Before/after photos"],
    highlights: ["Paint-safe wash", "Interior steam clean", "Before/after photos"],
    reviews: [
      {
        author: "Sofia L.",
        date: "Dec 2026",
        rating: 5,
        text: "The paint looks wet. They sent before and after photos without me asking.",
      },
      {
        author: "Andre M.",
        date: "Oct 2026",
        rating: 5,
        text: "Best detail my car has had. Worth every minute of the three hours.",
      },
    ],
  },
  [tentRentalService.id]: {
    image: tentImage,
    rating: 4.6,
    reviewCount: 127,
    tags: ["Delivery & setup", "Up to 50 guests", "Lighting"],
    highlights: ["Delivery & setup included", "Weather-checked install", "Next-day pickup"],
    reviews: [
      {
        author: "Hannah P.",
        date: "Nov 2026",
        rating: 5,
        text: "The tent and lights made the garden feel like a venue. Setup was seamless.",
      },
      {
        author: "Chris D.",
        date: "Sep 2026",
        rating: 4,
        text: "Great tent and it arrived on time. Pickup the next morning was easy.",
      },
    ],
  },
};

export function showcaseFor(serviceId: string | undefined | null): ServiceShowcase | null {
  return serviceId ? (showcase[serviceId] ?? null) : null;
}
