/**
 * Catalog of customer-facing editing blocks (client-safe, no server imports).
 * `field` is the ShopSettings boolean that turns the block on.
 * `live` = the storefront extension already renders it; the others are saved
 * now and start working when their storefront part ships.
 */
export const BLOCKS = [
  {
    key: "upsell-grid",
    title: "Upsell Products (Grid)",
    text: "Show upsell products in a grid on the thank-you and order status pages.",
    icon: "layout-columns-2",
    field: "tyUpsellEnabled",
    live: true,
  },
  {
    key: "contact",
    title: "Contact Information",
    text: "Let customers update their email or phone for shipping updates.",
    icon: "email",
    field: "allowContactChange",
    live: false,
  },
  {
    key: "address",
    title: "Shipping Address",
    text: "Allow customers to edit their shipping address.",
    icon: "location",
    field: "allowAddressChange",
    live: true,
  },
  {
    key: "quantities",
    title: "Product Quantities",
    text: "Let customers increase or decrease product quantities in their order.",
    icon: "plus",
    field: "allowQuantityChange",
    live: true,
  },
  {
    key: "upsell-list",
    title: "Upsell Products (List)",
    text: "Show upsell products in a list on the thank-you and order status pages.",
    icon: "list-bulleted",
    field: "recommendEnabled",
    live: true,
  },
  {
    key: "options",
    title: "Product Options",
    text: "Let customers swap size, color, or other options.",
    icon: "exchange",
    field: "allowVariantSwap",
    live: false,
  },
  {
    key: "discount",
    title: "Discount Code",
    text: "Let customers apply a forgotten discount code as store credit or a refund.",
    icon: "discount",
    field: "allowDiscountCode",
    live: false,
  },
  {
    key: "cancel",
    title: "Order Cancellation",
    text: "Let customers cancel unfulfilled orders with optional gift card interception.",
    icon: "x-circle",
    field: "allowCancel",
    live: true,
  },
  {
    key: "pickup",
    title: "Pickup Point Change",
    text: "Let customers move a parcel-shop order to another parcel shop. Needs a shipping integration; off until you turn it on.",
    icon: "location",
    field: "allowPickupChange",
    live: false,
  },
] as const;

export type BlockKey = (typeof BLOCKS)[number]["key"];
export type BlockField = (typeof BLOCKS)[number]["field"];

export const blockByKey = (key: string) => BLOCKS.find((b) => b.key === key);

/** Saved order first, then any blocks added later in catalog order. */
export function orderedBlocks(saved: string[]) {
  const known = saved.filter((k) => blockByKey(k));
  const rest = BLOCKS.map((b) => b.key).filter((k) => !known.includes(k));
  return [...known, ...rest].map((k) => blockByKey(k)!);
}
