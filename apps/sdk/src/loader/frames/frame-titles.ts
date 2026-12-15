// Titles for screen readers: the iframe title of each frame, and the wallet host's title for `expressCheckout`, which has no iframe; the loader cannot import the catalogs, so these mirror `loader.title.*` and `overlay.label`.
import type { ElementType } from "@openpurchase/core/public";

type Titles = Readonly<Record<ElementType | "overlay", string>>;

const EN: Titles = {
  card: "Card payment details",
  cardNumber: "Card number",
  cardExpiry: "Card expiry date",
  cardCvc: "Card security code",
  cardholderName: "Name on card",
  address: "Billing address",
  payment: "Payment methods",
  expressCheckout: "Express checkout",
  overlay: "Payment verification",
};

const TITLES: Readonly<Record<string, Titles>> = {
  en: EN,
  ar: {
    card: "تفاصيل الدفع بالبطاقة",
    cardNumber: "رقم البطاقة",
    cardExpiry: "تاريخ انتهاء البطاقة",
    cardCvc: "رمز أمان البطاقة",
    cardholderName: "الاسم على البطاقة",
    address: "عنوان الفوترة",
    payment: "طرق الدفع",
    expressCheckout: "الدفع السريع",
    overlay: "التحقق من الدفع",
  },
};

/** The title of a frame in a supported locale; any other locale gets English. */
export function frameTitle(locale: string, part: ElementType | "overlay"): string {
  return (TITLES[locale] ?? EN)[part];
}
