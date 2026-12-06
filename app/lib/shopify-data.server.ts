import { unauthenticated } from "../shopify.server";

export const normalizeShop = (dest: string) =>
  dest.replace(/^https?:\/\//, "").replace(/\/.*$/, "");

export interface ProductCard {
  id: string;
  title: string;
  image: string | null;
  price: string;
  currency: string;
  url: string;
}

/** Loads public product details for the thank-you page recommendations. */
export async function loadProductCards(shop: string, ids: string[]): Promise<ProductCard[]> {
  if (!ids.length) return [];
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    query RecommendationProducts($ids: [ID!]!) {
      shop { currencyCode }
      nodes(ids: $ids) {
        ... on Product {
          id
          title
          handle
          status
          onlineStoreUrl
          featuredMedia { preview { image { url } } }
          priceRangeV2 { minVariantPrice { amount currencyCode } }
        }
      }
    }`,
    { variables: { ids: ids.slice(0, 4) } },
  );
  const { data } = await res.json();
  type Node = {
    id?: string;
    title: string;
    handle: string;
    status: string;
    onlineStoreUrl?: string | null;
    featuredMedia?: { preview?: { image?: { url: string } | null } | null } | null;
    priceRangeV2: { minVariantPrice: { amount: string; currencyCode: string } };
  };
  const nodes = ((data?.nodes ?? []) as Array<Node | null>).filter(
    (n): n is Node => !!n?.id && n.status === "ACTIVE",
  );
  return nodes.map((n) => ({
    id: n.id!,
    title: n.title,
    image: n.featuredMedia?.preview?.image?.url ?? null,
    price: n.priceRangeV2.minVariantPrice.amount,
    currency: n.priceRangeV2.minVariantPrice.currencyCode,
    url: n.onlineStoreUrl || `https://${shop}/products/${n.handle}`,
  }));
}
