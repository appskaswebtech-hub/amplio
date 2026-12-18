/* eslint-disable eslint-comments/disable-enable-pair */
/* eslint-disable eslint-comments/no-unlimited-disable */
/* eslint-disable */
import type * as AdminTypes from './admin.types.js';

export type AddToOrderSearchQueryVariables = AdminTypes.Exact<{
  query: AdminTypes.Scalars['String']['input'];
}>;


export type AddToOrderSearchQuery = { products: { nodes: Array<Pick<AdminTypes.Product, 'id'>> } };

export type AddToOrderVariantQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type AddToOrderVariantQuery = { productVariant?: AdminTypes.Maybe<(
    Pick<AdminTypes.ProductVariant, 'availableForSale'>
    & { product: Pick<AdminTypes.Product, 'id' | 'status'> }
  )> };

export type CheckoutStrategyDiscountDeleteMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type CheckoutStrategyDiscountDeleteMutation = { discountCodeDelete?: AdminTypes.Maybe<(
    Pick<AdminTypes.DiscountCodeDeletePayload, 'deletedCodeDiscountId'>
    & { userErrors: Array<Pick<AdminTypes.DiscountUserError, 'field' | 'message'>> }
  )> };

export type CheckoutStrategyDiscountCreateMutationVariables = AdminTypes.Exact<{
  discount: AdminTypes.DiscountCodeBasicInput;
}>;


export type CheckoutStrategyDiscountCreateMutation = { discountCodeBasicCreate?: AdminTypes.Maybe<{ codeDiscountNode?: AdminTypes.Maybe<Pick<AdminTypes.DiscountCodeNode, 'id'>>, userErrors: Array<Pick<AdminTypes.DiscountUserError, 'field' | 'message'>> }> };

export type ForgottenCodeOrderQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type ForgottenCodeOrderQuery = { order?: AdminTypes.Maybe<(
    Pick<AdminTypes.Order, 'currencyCode' | 'discountCodes'>
    & { currentSubtotalPriceSet: { shopMoney: Pick<AdminTypes.MoneyV2, 'amount'> }, transactions: Array<(
      Pick<AdminTypes.OrderTransaction, 'id' | 'kind' | 'status' | 'gateway'>
      & { amountSet: { shopMoney: Pick<AdminTypes.MoneyV2, 'amount'> } }
    )> }
  )> };

export type ForgottenCodeLookupQueryVariables = AdminTypes.Exact<{
  code: AdminTypes.Scalars['String']['input'];
}>;


export type ForgottenCodeLookupQuery = { codeDiscountNodeByCode?: AdminTypes.Maybe<{ codeDiscount: { __typename: 'DiscountCodeApp' | 'DiscountCodeBxgy' | 'DiscountCodeFreeShipping' } | (
      { __typename: 'DiscountCodeBasic' }
      & Pick<AdminTypes.DiscountCodeBasic, 'status'>
      & { minimumRequirement?: AdminTypes.Maybe<Pick<AdminTypes.DiscountMinimumQuantity, 'greaterThanOrEqualToQuantity'> | { greaterThanOrEqualToSubtotal: Pick<AdminTypes.MoneyV2, 'amount'> }>, customerGets: { value: (
          Pick<AdminTypes.DiscountAmount, 'appliesOnEachItem'>
          & { amount: Pick<AdminTypes.MoneyV2, 'amount'> }
        ) | Pick<AdminTypes.DiscountPercentage, 'percentage'>, items: Pick<AdminTypes.AllDiscountItems, 'allItems'> | { products: { nodes: Array<Pick<AdminTypes.Product, 'id'>> }, productVariants: { nodes: Array<Pick<AdminTypes.ProductVariant, 'id'>> } } } }
    ) }> };

export type ForgottenCodeStoreCreditMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  credit: AdminTypes.StoreCreditAccountCreditInput;
}>;


export type ForgottenCodeStoreCreditMutation = { storeCreditAccountCredit?: AdminTypes.Maybe<{ storeCreditAccountTransaction?: AdminTypes.Maybe<Pick<AdminTypes.StoreCreditAccountCreditTransaction, 'id'>>, userErrors: Array<Pick<AdminTypes.StoreCreditAccountCreditUserError, 'field' | 'message'>> }> };

export type ForgottenCodeRefundMutationVariables = AdminTypes.Exact<{
  input: AdminTypes.RefundInput;
}>;


export type ForgottenCodeRefundMutation = { refundCreate?: AdminTypes.Maybe<{ refund?: AdminTypes.Maybe<Pick<AdminTypes.Refund, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerOrderForEditQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type CustomerOrderForEditQuery = { order?: AdminTypes.Maybe<(
    Pick<AdminTypes.Order, 'id' | 'name' | 'confirmationNumber' | 'createdAt' | 'cancelledAt' | 'displayFulfillmentStatus' | 'email' | 'phone' | 'currencyCode' | 'presentmentCurrencyCode' | 'sourceName' | 'tags' | 'discountCodes'>
    & { customAttributes: Array<Pick<AdminTypes.Attribute, 'key' | 'value'>>, customer?: AdminTypes.Maybe<Pick<AdminTypes.Customer, 'id'>>, currentTotalPriceSet: { shopMoney: Pick<AdminTypes.MoneyV2, 'amount'> }, shippingAddress?: AdminTypes.Maybe<Pick<AdminTypes.MailingAddress, 'firstName' | 'lastName' | 'address1' | 'address2' | 'city' | 'province' | 'provinceCode' | 'zip' | 'country' | 'phone' | 'countryCodeV2'>>, lineItems: { nodes: Array<(
        Pick<AdminTypes.LineItem, 'id' | 'title' | 'variantTitle' | 'currentQuantity'>
        & { product?: AdminTypes.Maybe<Pick<AdminTypes.Product, 'id'>>, variant?: AdminTypes.Maybe<Pick<AdminTypes.ProductVariant, 'id'>>, sellingPlan?: AdminTypes.Maybe<Pick<AdminTypes.LineItemSellingPlan, 'name'>>, originalUnitPriceSet: { shopMoney: Pick<AdminTypes.MoneyV2, 'amount'>, presentmentMoney: Pick<AdminTypes.MoneyV2, 'amount'> }, image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }
      )> } }
  )>, shop: Pick<AdminTypes.Shop, 'ianaTimezone'> };

export type CustomerUpdateShippingMutationVariables = AdminTypes.Exact<{
  input: AdminTypes.OrderInput;
}>;


export type CustomerUpdateShippingMutation = { orderUpdate?: AdminTypes.Maybe<{ order?: AdminTypes.Maybe<Pick<AdminTypes.Order, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerEditBeginMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type CustomerEditBeginMutation = { orderEditBegin?: AdminTypes.Maybe<{ calculatedOrder?: AdminTypes.Maybe<(
      Pick<AdminTypes.CalculatedOrder, 'id'>
      & { lineItems: { nodes: Array<Pick<AdminTypes.CalculatedLineItem, 'id' | 'quantity'>> } }
    )>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerEditSetQtyMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  lineItemId: AdminTypes.Scalars['ID']['input'];
  quantity: AdminTypes.Scalars['Int']['input'];
}>;


export type CustomerEditSetQtyMutation = { orderEditSetQuantity?: AdminTypes.Maybe<{ calculatedOrder?: AdminTypes.Maybe<Pick<AdminTypes.CalculatedOrder, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerEditCommitMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type CustomerEditCommitMutation = { orderEditCommit?: AdminTypes.Maybe<{ order?: AdminTypes.Maybe<Pick<AdminTypes.Order, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerAddBeginMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type CustomerAddBeginMutation = { orderEditBegin?: AdminTypes.Maybe<{ calculatedOrder?: AdminTypes.Maybe<Pick<AdminTypes.CalculatedOrder, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerAddVariantMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  variantId: AdminTypes.Scalars['ID']['input'];
  quantity: AdminTypes.Scalars['Int']['input'];
}>;


export type CustomerAddVariantMutation = { orderEditAddVariant?: AdminTypes.Maybe<{ calculatedLineItem?: AdminTypes.Maybe<Pick<AdminTypes.CalculatedLineItem, 'id' | 'title' | 'variantTitle'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerAddDiscountMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  lineItemId: AdminTypes.Scalars['ID']['input'];
  discount: AdminTypes.OrderEditAppliedDiscountInput;
}>;


export type CustomerAddDiscountMutation = { orderEditAddLineItemDiscount?: AdminTypes.Maybe<{ calculatedLineItem?: AdminTypes.Maybe<Pick<AdminTypes.CalculatedLineItem, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerAddCommitMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type CustomerAddCommitMutation = { orderEditCommit?: AdminTypes.Maybe<{ order?: AdminTypes.Maybe<(
      Pick<AdminTypes.Order, 'statusPageUrl'>
      & { totalOutstandingSet: { presentmentMoney: Pick<AdminTypes.MoneyV2, 'amount' | 'currencyCode'> }, paymentCollectionDetails: Pick<AdminTypes.OrderPaymentCollectionDetails, 'additionalPaymentCollectionUrl'> }
    )>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type CustomerCancelOrderMutationVariables = AdminTypes.Exact<{
  orderId: AdminTypes.Scalars['ID']['input'];
  staffNote?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type CustomerCancelOrderMutation = { orderCancel?: AdminTypes.Maybe<{ job?: AdminTypes.Maybe<Pick<AdminTypes.Job, 'id'>>, orderCancelUserErrors: Array<Pick<AdminTypes.OrderCancelUserError, 'field' | 'message' | 'code'>> }> };

export type RecentTrackerStatusQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type RecentTrackerStatusQuery = { themes?: AdminTypes.Maybe<{ nodes: Array<(
      Pick<AdminTypes.OnlineStoreTheme, 'id'>
      & { files?: AdminTypes.Maybe<{ nodes: Array<{ body: Pick<AdminTypes.OnlineStoreThemeFileBodyText, 'content'> }> }> }
    )> }> };

export type RecommendationProductsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type RecommendationProductsQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'>, nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'id' | 'title' | 'handle' | 'status' | 'onlineStoreUrl'>
    & { featuredMedia?: AdminTypes.Maybe<{ preview?: AdminTypes.Maybe<{ image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }> }>, priceRangeV2: { minVariantPrice: Pick<AdminTypes.MoneyV2, 'amount' | 'currencyCode'> } }
  )>> };

export type ShopifyPaymentsStatusQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type ShopifyPaymentsStatusQuery = { shopifyPaymentsAccount?: AdminTypes.Maybe<Pick<AdminTypes.ShopifyPaymentsAccount, 'activated'>> };

export type ShopifyPaymentsOrdersQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type ShopifyPaymentsOrdersQuery = { orders: { nodes: Array<Pick<AdminTypes.Order, 'id'>> } };

export type StrategyReachOrdersQueryVariables = AdminTypes.Exact<{
  after?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
  query?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type StrategyReachOrdersQuery = { orders: { pageInfo: Pick<AdminTypes.PageInfo, 'hasNextPage' | 'endCursor'>, nodes: Array<(
      Pick<AdminTypes.Order, 'createdAt' | 'tags' | 'discountCodes'>
      & { currentTotalPriceSet: { shopMoney: Pick<AdminTypes.MoneyV2, 'amount'> }, shippingAddress?: AdminTypes.Maybe<Pick<AdminTypes.MailingAddress, 'countryCodeV2'>>, customAttributes: Array<Pick<AdminTypes.Attribute, 'key' | 'value'>>, customer?: AdminTypes.Maybe<Pick<AdminTypes.Customer, 'tags' | 'numberOfOrders'>>, lineItems: { nodes: Array<(
          Pick<AdminTypes.LineItem, 'currentQuantity'>
          & { product?: AdminTypes.Maybe<Pick<AdminTypes.Product, 'id'>>, variant?: AdminTypes.Maybe<Pick<AdminTypes.ProductVariant, 'id'>>, sellingPlan?: AdminTypes.Maybe<Pick<AdminTypes.LineItemSellingPlan, 'name'>> }
        )> } }
    )> } };

export type StrategyReachProductsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyReachProductsQuery = { nodes: Array<AdminTypes.Maybe<Pick<AdminTypes.Product, 'id' | 'title' | 'tags' | 'productType'>>> };

export type StrategyReachCollectionsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyReachCollectionsQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Collection, 'id'>
    & { products: { nodes: Array<Pick<AdminTypes.Product, 'id'>> } }
  )>> };

export type StrategyBoughtSkusQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyBoughtSkusQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'id'>
    & { variants: { nodes: Array<Pick<AdminTypes.ProductVariant, 'sku'>> } }
  )>> };

export type StrategySkuVariantsQueryVariables = AdminTypes.Exact<{
  query: AdminTypes.Scalars['String']['input'];
  first: AdminTypes.Scalars['Int']['input'];
}>;


export type StrategySkuVariantsQuery = { productVariants: { nodes: Array<(
      Pick<AdminTypes.ProductVariant, 'id' | 'sku' | 'title'>
      & { product: Pick<AdminTypes.Product, 'id' | 'title' | 'status'> }
    )> } };

export type StrategyRuleMetafieldQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
  namespace: AdminTypes.Scalars['String']['input'];
  key: AdminTypes.Scalars['String']['input'];
}>;


export type StrategyRuleMetafieldQuery = { nodes: Array<AdminTypes.Maybe<{ metafield?: AdminTypes.Maybe<{ reference?: AdminTypes.Maybe<Pick<AdminTypes.Product, 'id'>>, references?: AdminTypes.Maybe<{ nodes: Array<AdminTypes.Maybe<Pick<AdminTypes.Product, 'id'>>> }> }> }>> };

export type StrategyRuleSameQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
  namespace: AdminTypes.Scalars['String']['input'];
  key: AdminTypes.Scalars['String']['input'];
  withMf: AdminTypes.Scalars['Boolean']['input'];
}>;


export type StrategyRuleSameQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'vendor' | 'productType'>
    & { metafield?: AdminTypes.Maybe<Pick<AdminTypes.Metafield, 'value'>> }
  )>> };

export type StrategyOrderFactsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyOrderFactsQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'id' | 'title' | 'tags' | 'productType'>
    & { collections: { nodes: Array<Pick<AdminTypes.Collection, 'id'>> } }
  )>> };

export type StrategyCustomerFactsQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  segmentIds: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
  withSegments: AdminTypes.Scalars['Boolean']['input'];
}>;


export type StrategyCustomerFactsQuery = { customer?: AdminTypes.Maybe<Pick<AdminTypes.Customer, 'tags' | 'numberOfOrders'>>, customerSegmentMembership?: { memberships: Array<Pick<AdminTypes.SegmentMembership, 'segmentId' | 'isMember'>> } };

export type CustomerUpdateContactMutationVariables = AdminTypes.Exact<{
  input: AdminTypes.OrderInput;
}>;


export type CustomerUpdateContactMutation = { orderUpdate?: AdminTypes.Maybe<{ order?: AdminTypes.Maybe<Pick<AdminTypes.Order, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type ThankYouLineOptionsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type ThankYouLineOptionsQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'id'>
    & { variants: { nodes: Array<Pick<AdminTypes.ProductVariant, 'id' | 'title' | 'price' | 'availableForSale'>> } }
  )>> };

export type ThankYouEditBeginMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type ThankYouEditBeginMutation = { orderEditBegin?: AdminTypes.Maybe<{ calculatedOrder?: AdminTypes.Maybe<(
      Pick<AdminTypes.CalculatedOrder, 'id'>
      & { lineItems: { nodes: Array<Pick<AdminTypes.CalculatedLineItem, 'id' | 'quantity'>> } }
    )>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type ThankYouSetQtyMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  lineItemId: AdminTypes.Scalars['ID']['input'];
  quantity: AdminTypes.Scalars['Int']['input'];
}>;


export type ThankYouSetQtyMutation = { orderEditSetQuantity?: AdminTypes.Maybe<{ calculatedOrder?: AdminTypes.Maybe<Pick<AdminTypes.CalculatedOrder, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type ThankYouEditCommitMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  note?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type ThankYouEditCommitMutation = { orderEditCommit?: AdminTypes.Maybe<{ order?: AdminTypes.Maybe<(
      Pick<AdminTypes.Order, 'statusPageUrl'>
      & { totalOutstandingSet: { presentmentMoney: Pick<AdminTypes.MoneyV2, 'amount' | 'currencyCode'> }, paymentCollectionDetails: Pick<AdminTypes.OrderPaymentCollectionDetails, 'additionalPaymentCollectionUrl'> }
    )>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type ThankYouSwapAddMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
  variantId: AdminTypes.Scalars['ID']['input'];
  quantity: AdminTypes.Scalars['Int']['input'];
}>;


export type ThankYouSwapAddMutation = { orderEditAddVariant?: AdminTypes.Maybe<{ calculatedLineItem?: AdminTypes.Maybe<Pick<AdminTypes.CalculatedLineItem, 'id'>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type ThankYouUpsellDiscountDeleteMutationVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type ThankYouUpsellDiscountDeleteMutation = { discountCodeDelete?: AdminTypes.Maybe<(
    Pick<AdminTypes.DiscountCodeDeletePayload, 'deletedCodeDiscountId'>
    & { userErrors: Array<Pick<AdminTypes.DiscountUserError, 'field' | 'message'>> }
  )> };

export type ThankYouUpsellDiscountCreateMutationVariables = AdminTypes.Exact<{
  discount: AdminTypes.DiscountCodeBasicInput;
}>;


export type ThankYouUpsellDiscountCreateMutation = { discountCodeBasicCreate?: AdminTypes.Maybe<{ codeDiscountNode?: AdminTypes.Maybe<Pick<AdminTypes.DiscountCodeNode, 'id'>>, userErrors: Array<Pick<AdminTypes.DiscountUserError, 'field' | 'message'>> }> };

export type ThankYouUpsellProductsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
  country: AdminTypes.CountryCode;
  local: AdminTypes.Scalars['Boolean']['input'];
}>;


export type ThankYouUpsellProductsQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'>, nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'id' | 'title' | 'status' | 'description'>
    & { featuredMedia?: AdminTypes.Maybe<{ preview?: AdminTypes.Maybe<{ image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }> }>, variants: { nodes: Array<(
        Pick<AdminTypes.ProductVariant, 'id' | 'title' | 'price' | 'compareAtPrice' | 'availableForSale'>
        & { selectedOptions: Array<Pick<AdminTypes.SelectedOption, 'name' | 'value'>>, image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>>, contextualPricing?: { price: Pick<AdminTypes.MoneyV2, 'amount' | 'currencyCode'>, compareAtPrice?: AdminTypes.Maybe<Pick<AdminTypes.MoneyV2, 'amount'>> } }
      )> } }
  )>> };

export type UpsellBestSellersQueryVariables = AdminTypes.Exact<{
  after?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
  query?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type UpsellBestSellersQuery = { orders: { pageInfo: Pick<AdminTypes.PageInfo, 'hasNextPage' | 'endCursor'>, nodes: Array<{ lineItems: { nodes: Array<(
          Pick<AdminTypes.LineItem, 'quantity'>
          & { product?: AdminTypes.Maybe<Pick<AdminTypes.Product, 'id'>> }
        )> } }> } };

export type PostPurchaseVariantsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type PostPurchaseVariantsQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.ProductVariant, 'id' | 'title' | 'price' | 'compareAtPrice' | 'availableForSale'>
    & { image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>>, product: (
      Pick<AdminTypes.Product, 'title'>
      & { featuredMedia?: AdminTypes.Maybe<{ preview?: AdminTypes.Maybe<{ image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }> }> }
    ) }
  )>> };

export type SignChangesetVariantQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type SignChangesetVariantQuery = { productVariant?: AdminTypes.Maybe<(
    Pick<AdminTypes.ProductVariant, 'price' | 'compareAtPrice' | 'availableForSale'>
    & { product: Pick<AdminTypes.Product, 'id'> }
  )> };

export type DashboardShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type DashboardShopQuery = { shop: (
    Pick<AdminTypes.Shop, 'currencyCode'>
    & { primaryDomain: Pick<AdminTypes.Domain, 'host'> }
  ) };

export type AnalyticsOrdersQueryVariables = AdminTypes.Exact<{
  after?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
  query?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type AnalyticsOrdersQuery = { orders: { pageInfo: Pick<AdminTypes.PageInfo, 'hasNextPage' | 'endCursor'>, nodes: Array<Pick<AdminTypes.Order, 'createdAt'>> } };

export type AnalyticsShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type AnalyticsShopQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'> };

export type BlockShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type BlockShopQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'> };

export type StrategyPickerVariantsQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyPickerVariantsQuery = { product?: AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'tracksInventory'>
    & { variants: { nodes: Array<Pick<AdminTypes.ProductVariant, 'id' | 'title' | 'price' | 'inventoryQuantity'>> } }
  )> };

export type StrategyPickerVariantParentsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyPickerVariantParentsQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.ProductVariant, 'id'>
    & { product: Pick<AdminTypes.Product, 'id'> }
  )>> };

export type StrategyPickerProductsQueryVariables = AdminTypes.Exact<{
  query?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type StrategyPickerProductsQuery = { products: { nodes: Array<(
      Pick<AdminTypes.Product, 'id' | 'title' | 'totalInventory' | 'tracksInventory'>
      & { featuredMedia?: AdminTypes.Maybe<{ preview?: AdminTypes.Maybe<{ image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }> }>, variantsCount?: AdminTypes.Maybe<Pick<AdminTypes.Count, 'count'>>, priceRangeV2: { minVariantPrice: Pick<AdminTypes.MoneyV2, 'amount'>, maxVariantPrice: Pick<AdminTypes.MoneyV2, 'amount'> }, options: Array<Pick<AdminTypes.ProductOption, 'name'>>, variants: { nodes: Array<Pick<AdminTypes.ProductVariant, 'id' | 'price'>> } }
    )>, pageInfo: Pick<AdminTypes.PageInfo, 'hasNextPage'> } };

export type StrategyVariantSkuQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyVariantSkuQuery = { productVariant?: AdminTypes.Maybe<(
    Pick<AdminTypes.ProductVariant, 'id' | 'sku'>
    & { product: Pick<AdminTypes.Product, 'id'> }
  )> };

export type StrategySourcePreviewQueryVariables = AdminTypes.Exact<{
  query: AdminTypes.Scalars['String']['input'];
}>;


export type StrategySourcePreviewQuery = { productsCount?: AdminTypes.Maybe<Pick<AdminTypes.Count, 'count' | 'precision'>>, products: { nodes: Array<(
      Pick<AdminTypes.Product, 'id' | 'title'>
      & { featuredMedia?: AdminTypes.Maybe<{ preview?: AdminTypes.Maybe<{ image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }> }>, priceRangeV2: { minVariantPrice: Pick<AdminTypes.MoneyV2, 'amount'> } }
    )> } };

export type StrategyPreviewProductsQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyPreviewProductsQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.Product, 'id' | 'title'>
    & { featuredMedia?: AdminTypes.Maybe<{ preview?: AdminTypes.Maybe<{ image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }> }>, priceRangeV2: { minVariantPrice: Pick<AdminTypes.MoneyV2, 'amount'> } }
  )>> };

export type SettingsGeneralShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type SettingsGeneralShopQuery = { shop: Pick<AdminTypes.Shop, 'name' | 'currencyCode' | 'ianaTimezone' | 'timezoneOffset'> };

export type SettingsAnalyticsShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type SettingsAnalyticsShopQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'> };

export type SettingsCheckoutShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type SettingsCheckoutShopQuery = { shop: (
    Pick<AdminTypes.Shop, 'currencyCode' | 'shipsToCountries'>
    & { currencySettings: { nodes: Array<Pick<AdminTypes.CurrencySetting, 'currencyCode' | 'enabled'>> } }
  ) };

export type SettingsChannelsQueryVariables = AdminTypes.Exact<{
  after?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
  query?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type SettingsChannelsQuery = { orders: { pageInfo: Pick<AdminTypes.PageInfo, 'hasNextPage' | 'endCursor'>, nodes: Array<(
      Pick<AdminTypes.Order, 'sourceName'>
      & { app?: AdminTypes.Maybe<Pick<AdminTypes.OrderApp, 'name'>> }
    )> } };

export type SettingsTimezoneQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type SettingsTimezoneQuery = { shop: Pick<AdminTypes.Shop, 'ianaTimezone'> };

export type SettingsTrackingShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type SettingsTrackingShopQuery = { shop: { primaryDomain: Pick<AdminTypes.Domain, 'host'> } };

export type PlanVolumeQueryVariables = AdminTypes.Exact<{
  query?: AdminTypes.InputMaybe<AdminTypes.Scalars['String']['input']>;
}>;


export type PlanVolumeQuery = { ordersCount?: AdminTypes.Maybe<Pick<AdminTypes.Count, 'count'>> };

export type SplitTestShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type SplitTestShopQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'> };

export type StrategyMarketsQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategyMarketsQuery = { markets: { nodes: Array<(
      Pick<AdminTypes.Market, 'name' | 'status'>
      & { currencySettings?: AdminTypes.Maybe<{ baseCurrency: Pick<AdminTypes.CurrencySetting, 'currencyCode'> }>, conditions?: AdminTypes.Maybe<{ regionsCondition?: AdminTypes.Maybe<{ regions: { nodes: Array<Pick<AdminTypes.MarketRegionCountry, 'code'>> } }> }> }
    )> } };

export type StrategySegmentsQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategySegmentsQuery = { segments: { nodes: Array<Pick<AdminTypes.Segment, 'id' | 'name'>> } };

export type StrategyProductTagsQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategyProductTagsQuery = { productTags?: AdminTypes.Maybe<Pick<AdminTypes.StringConnection, 'nodes'>> };

export type StrategyProductTypesQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategyProductTypesQuery = { productTypes?: AdminTypes.Maybe<Pick<AdminTypes.StringConnection, 'nodes'>> };

export type StrategyProductMetafieldDefsQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategyProductMetafieldDefsQuery = { metafieldDefinitions: { nodes: Array<(
      Pick<AdminTypes.MetafieldDefinition, 'name' | 'namespace' | 'key'>
      & { type: Pick<AdminTypes.MetafieldDefinitionType, 'name'> }
    )> } };

export type StrategyEditorShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategyEditorShopQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode' | 'shipsToCountries' | 'ianaTimezone'> };

export type StrategyModulePricesQueryVariables = AdminTypes.Exact<{
  ids: Array<AdminTypes.Scalars['ID']['input']> | AdminTypes.Scalars['ID']['input'];
}>;


export type StrategyModulePricesQuery = { nodes: Array<AdminTypes.Maybe<(
    Pick<AdminTypes.ProductVariant, 'id' | 'title' | 'price'>
    & { product: (
      Pick<AdminTypes.Product, 'id'>
      & { options: Array<Pick<AdminTypes.ProductOption, 'name'>> }
    ) }
  )>> };

export type StrategyPreviewSamplesQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategyPreviewSamplesQuery = { products: { nodes: Array<(
      Pick<AdminTypes.Product, 'id' | 'title'>
      & { featuredMedia?: AdminTypes.Maybe<{ preview?: AdminTypes.Maybe<{ image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }> }>, variants: { nodes: Array<Pick<AdminTypes.ProductVariant, 'id' | 'price'>> } }
    )> } };

export type StrategyAnalyticsShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategyAnalyticsShopQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'> };

export type StrategiesShopQueryVariables = AdminTypes.Exact<{ [key: string]: never; }>;


export type StrategiesShopQuery = { shop: Pick<AdminTypes.Shop, 'currencyCode'> };

export type TrackOrderQueryVariables = AdminTypes.Exact<{
  query: AdminTypes.Scalars['String']['input'];
}>;


export type TrackOrderQuery = { orders: { nodes: Array<(
      Pick<AdminTypes.Order, 'id' | 'name' | 'email' | 'createdAt' | 'cancelledAt' | 'displayFinancialStatus' | 'displayFulfillmentStatus'>
      & { customer?: AdminTypes.Maybe<Pick<AdminTypes.Customer, 'id'>>, totalPriceSet: { presentmentMoney: Pick<AdminTypes.MoneyV2, 'amount' | 'currencyCode'> }, shippingAddress?: AdminTypes.Maybe<Pick<AdminTypes.MailingAddress, 'city' | 'countryCodeV2'>>, lineItems: { nodes: Array<(
          Pick<AdminTypes.LineItem, 'title' | 'variantTitle' | 'currentQuantity'>
          & { product?: AdminTypes.Maybe<Pick<AdminTypes.Product, 'id'>>, image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }
        )> }, fulfillments: Array<(
        Pick<AdminTypes.Fulfillment, 'displayStatus' | 'estimatedDeliveryAt' | 'deliveredAt' | 'inTransitAt'>
        & { trackingInfo: Array<Pick<AdminTypes.FulfillmentTrackingInfo, 'company' | 'number' | 'url'>> }
      )> }
    )> } };

interface GeneratedQueryTypes {
  "#graphql\n    query AddToOrderSearch($query: String!) {\n      products(first: 12, query: $query) { nodes { id } }\n    }": {return: AddToOrderSearchQuery, variables: AddToOrderSearchQueryVariables},
  "#graphql\n    query AddToOrderVariant($id: ID!) {\n      productVariant(id: $id) { availableForSale product { id status } }\n    }": {return: AddToOrderVariantQuery, variables: AddToOrderVariantQueryVariables},
  "#graphql\n    query ForgottenCodeOrder($id: ID!) {\n      order(id: $id) {\n        currencyCode\n        discountCodes\n        currentSubtotalPriceSet { shopMoney { amount } }\n        transactions(first: 20) {\n          id\n          kind\n          status\n          gateway\n          amountSet { shopMoney { amount } }\n        }\n      }\n    }": {return: ForgottenCodeOrderQuery, variables: ForgottenCodeOrderQueryVariables},
  "#graphql\n    query ForgottenCodeLookup($code: String!) {\n      codeDiscountNodeByCode(code: $code) {\n        codeDiscount {\n          __typename\n          ... on DiscountCodeBasic {\n            status\n            minimumRequirement {\n              ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount } }\n              ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity }\n            }\n            customerGets {\n              value {\n                ... on DiscountPercentage { percentage }\n                ... on DiscountAmount { amount { amount } appliesOnEachItem }\n              }\n              items {\n                ... on AllDiscountItems { allItems }\n                ... on DiscountProducts {\n                  products(first: 100) { nodes { id } }\n                  productVariants(first: 100) { nodes { id } }\n                }\n              }\n            }\n          }\n        }\n      }\n    }": {return: ForgottenCodeLookupQuery, variables: ForgottenCodeLookupQueryVariables},
  "#graphql\n    query CustomerOrderForEdit($id: ID!) {\n      order(id: $id) {\n        id\n        name\n        confirmationNumber\n        createdAt\n        cancelledAt\n        displayFulfillmentStatus\n        email\n        phone\n        currencyCode\n        presentmentCurrencyCode\n        sourceName\n        tags\n        discountCodes\n        customAttributes { key value }\n        customer { id }\n        currentTotalPriceSet { shopMoney { amount } }\n        shippingAddress {\n          firstName lastName address1 address2 city province provinceCode zip country phone countryCodeV2\n        }\n        lineItems(first: 50) {\n          nodes {\n            id\n            title\n            variantTitle\n            currentQuantity\n            product { id }\n            variant { id }\n            sellingPlan { name }\n            originalUnitPriceSet { shopMoney { amount } presentmentMoney { amount } }\n            image { url(transform: { maxWidth: 160, maxHeight: 160 }) }\n          }\n        }\n      }\n      shop { ianaTimezone }\n    }": {return: CustomerOrderForEditQuery, variables: CustomerOrderForEditQueryVariables},
  "#graphql\n      query RecentTrackerStatus {\n        themes(first: 1, roles: [MAIN]) {\n          nodes {\n            id\n            files(filenames: [\"config/settings_data.json\"], first: 1) {\n              nodes { body { ... on OnlineStoreThemeFileBodyText { content } } }\n            }\n          }\n        }\n      }": {return: RecentTrackerStatusQuery, variables: RecentTrackerStatusQueryVariables},
  "#graphql\n    query RecommendationProducts($ids: [ID!]!) {\n      shop { currencyCode }\n      nodes(ids: $ids) {\n        ... on Product {\n          id\n          title\n          handle\n          status\n          onlineStoreUrl\n          featuredMedia { preview { image { url } } }\n          priceRangeV2 { minVariantPrice { amount currencyCode } }\n        }\n      }\n    }": {return: RecommendationProductsQuery, variables: RecommendationProductsQueryVariables},
  "#graphql\n      query ShopifyPaymentsStatus {\n        shopifyPaymentsAccount { activated }\n      }": {return: ShopifyPaymentsStatusQuery, variables: ShopifyPaymentsStatusQueryVariables},
  "#graphql\n      query ShopifyPaymentsOrders {\n        orders(first: 1, query: \"gateway:shopify_payments\") { nodes { id } }\n      }": {return: ShopifyPaymentsOrdersQuery, variables: ShopifyPaymentsOrdersQueryVariables},
  "#graphql\n      query StrategyReachOrders($after: String, $query: String) {\n        orders(first: 25, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {\n          pageInfo { hasNextPage endCursor }\n          nodes {\n            createdAt\n            currentTotalPriceSet { shopMoney { amount } }\n            shippingAddress { countryCodeV2 }\n            tags\n            discountCodes\n            customAttributes { key value }\n            customer { tags numberOfOrders }\n            lineItems(first: 7) {\n              nodes { currentQuantity product { id } variant { id } sellingPlan { name } }\n            }\n          }\n        }\n      }": {return: StrategyReachOrdersQuery, variables: StrategyReachOrdersQueryVariables},
  "#graphql\n      query StrategyReachProducts($ids: [ID!]!) {\n        nodes(ids: $ids) { ... on Product { id title tags productType } }\n      }": {return: StrategyReachProductsQuery, variables: StrategyReachProductsQueryVariables},
  "#graphql\n      query StrategyReachCollections($ids: [ID!]!) {\n        nodes(ids: $ids) { ... on Collection { id products(first: 250) { nodes { id } } } }\n      }": {return: StrategyReachCollectionsQuery, variables: StrategyReachCollectionsQueryVariables},
  "#graphql\n    query StrategyBoughtSkus($ids: [ID!]!) {\n      nodes(ids: $ids) { ... on Product { id variants(first: 20) { nodes { sku } } } }\n    }": {return: StrategyBoughtSkusQuery, variables: StrategyBoughtSkusQueryVariables},
  "#graphql\n    query StrategySkuVariants($query: String!, $first: Int!) {\n      productVariants(first: $first, query: $query) { nodes { id sku title product { id title status } } }\n    }": {return: StrategySkuVariantsQuery, variables: StrategySkuVariantsQueryVariables},
  "#graphql\n        query StrategyRuleMetafield($ids: [ID!]!, $namespace: String!, $key: String!) {\n          nodes(ids: $ids) {\n            ... on Product {\n              metafield(namespace: $namespace, key: $key) {\n                reference { ... on Product { id } }\n                references(first: 10) { nodes { ... on Product { id } } }\n              }\n            }\n          }\n        }": {return: StrategyRuleMetafieldQuery, variables: StrategyRuleMetafieldQueryVariables},
  "#graphql\n        query StrategyRuleSame($ids: [ID!]!, $namespace: String!, $key: String!, $withMf: Boolean!) {\n          nodes(ids: $ids) {\n            ... on Product {\n              vendor\n              productType\n              metafield(namespace: $namespace, key: $key) @include(if: $withMf) { value }\n            }\n          }\n        }": {return: StrategyRuleSameQuery, variables: StrategyRuleSameQueryVariables},
  "#graphql\n    query StrategyOrderFacts($ids: [ID!]!) {\n      nodes(ids: $ids) { ... on Product { id title tags productType collections(first: 100) { nodes { id } } } }\n    }": {return: StrategyOrderFactsQuery, variables: StrategyOrderFactsQueryVariables},
  "#graphql\n    query StrategyCustomerFacts($id: ID!, $segmentIds: [ID!]!, $withSegments: Boolean!) {\n      customer(id: $id) { tags numberOfOrders }\n      customerSegmentMembership(customerId: $id, segmentIds: $segmentIds) @include(if: $withSegments) {\n        memberships { segmentId isMember }\n      }\n    }": {return: StrategyCustomerFactsQuery, variables: StrategyCustomerFactsQueryVariables},
  "#graphql\n    query ThankYouLineOptions($ids: [ID!]!) {\n      nodes(ids: $ids) {\n        ... on Product {\n          id\n          variants(first: 50) { nodes { id title price availableForSale } }\n        }\n      }\n    }": {return: ThankYouLineOptionsQuery, variables: ThankYouLineOptionsQueryVariables},
  "#graphql\n    query ThankYouUpsellProducts($ids: [ID!]!, $country: CountryCode!, $local: Boolean!) {\n      shop { currencyCode }\n      nodes(ids: $ids) {\n        ... on Product {\n          id\n          title\n          status\n          description(truncateAt: 140)\n          featuredMedia { preview { image { url(transform: { maxWidth: 200, maxHeight: 200 }) } } }\n          variants(first: 20) {\n            nodes {\n              id\n              title\n              price\n              compareAtPrice\n              availableForSale\n              selectedOptions { name value }\n              image { url(transform: { maxWidth: 200, maxHeight: 200 }) }\n              contextualPricing(context: { country: $country }) @include(if: $local) {\n                price { amount currencyCode }\n                compareAtPrice { amount }\n              }\n            }\n          }\n        }\n      }\n    }": {return: ThankYouUpsellProductsQuery, variables: ThankYouUpsellProductsQueryVariables},
  "#graphql\n      query UpsellBestSellers($after: String, $query: String) {\n        orders(first: 50, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {\n          pageInfo { hasNextPage endCursor }\n          nodes { lineItems(first: 10) { nodes { quantity product { id } } } }\n        }\n      }": {return: UpsellBestSellersQuery, variables: UpsellBestSellersQueryVariables},
  "#graphql\n      query PostPurchaseVariants($ids: [ID!]!) {\n        nodes(ids: $ids) {\n          ... on ProductVariant {\n            id\n            title\n            price\n            compareAtPrice\n            availableForSale\n            image { url }\n            product { title featuredMedia { preview { image { url } } } }\n          }\n        }\n      }": {return: PostPurchaseVariantsQuery, variables: PostPurchaseVariantsQueryVariables},
  "#graphql\n        query SignChangesetVariant($id: ID!) { productVariant(id: $id) { price compareAtPrice availableForSale product { id } } }": {return: SignChangesetVariantQuery, variables: SignChangesetVariantQueryVariables},
  "#graphql\n      query DashboardShop { shop { currencyCode primaryDomain { host } } }": {return: DashboardShopQuery, variables: DashboardShopQueryVariables},
  "#graphql\n      query AnalyticsOrders($after: String, $query: String) {\n        orders(first: 250, after: $after, query: $query, sortKey: CREATED_AT) {\n          pageInfo { hasNextPage endCursor }\n          nodes { createdAt }\n        }\n      }": {return: AnalyticsOrdersQuery, variables: AnalyticsOrdersQueryVariables},
  "#graphql\n      query AnalyticsShop { shop { currencyCode } }": {return: AnalyticsShopQuery, variables: AnalyticsShopQueryVariables},
  "#graphql\n    query BlockShop { shop { currencyCode } }": {return: BlockShopQuery, variables: BlockShopQueryVariables},
  "#graphql\n        query StrategyPickerVariants($id: ID!) {\n          product(id: $id) {\n            tracksInventory\n            variants(first: 100) { nodes { id title price inventoryQuantity } }\n          }\n        }": {return: StrategyPickerVariantsQuery, variables: StrategyPickerVariantsQueryVariables},
  "#graphql\n        query StrategyPickerVariantParents($ids: [ID!]!) {\n          nodes(ids: $ids) { ... on ProductVariant { id product { id } } }\n        }": {return: StrategyPickerVariantParentsQuery, variables: StrategyPickerVariantParentsQueryVariables},
  "#graphql\n      query StrategyPickerProducts($query: String) {\n        products(first: 100, sortKey: TITLE, query: $query) {\n          nodes {\n            id\n            title\n            totalInventory\n            tracksInventory\n            featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) } } }\n            variantsCount { count }\n            priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } }\n            options { name }\n            variants(first: 1) { nodes { id price } }\n          }\n          pageInfo { hasNextPage }\n        }\n      }": {return: StrategyPickerProductsQuery, variables: StrategyPickerProductsQueryVariables},
  "#graphql\n        query StrategyVariantSku($id: ID!) { productVariant(id: $id) { id sku product { id } } }": {return: StrategyVariantSkuQuery, variables: StrategyVariantSkuQueryVariables},
  "#graphql\n      query StrategySourcePreview($query: String!) {\n        productsCount(query: $query, limit: 1000) { count precision }\n        products(first: 6, query: $query, sortKey: TITLE) {\n          nodes {\n            id\n            title\n            featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) } } }\n            priceRangeV2 { minVariantPrice { amount } }\n          }\n        }\n      }": {return: StrategySourcePreviewQuery, variables: StrategySourcePreviewQueryVariables},
  "#graphql\n    query StrategyPreviewProducts($ids: [ID!]!) {\n      nodes(ids: $ids) {\n        ... on Product {\n          id\n          title\n          featuredMedia { preview { image { url(transform: { maxWidth: 80, maxHeight: 80 }) } } }\n          priceRangeV2 { minVariantPrice { amount } }\n        }\n      }\n    }": {return: StrategyPreviewProductsQuery, variables: StrategyPreviewProductsQueryVariables},
  "#graphql\n      query SettingsGeneralShop { shop { name currencyCode ianaTimezone timezoneOffset } }": {return: SettingsGeneralShopQuery, variables: SettingsGeneralShopQueryVariables},
  "#graphql\n      query SettingsAnalyticsShop { shop { currencyCode } }": {return: SettingsAnalyticsShopQuery, variables: SettingsAnalyticsShopQueryVariables},
  "#graphql\n      query SettingsCheckoutShop {\n        shop { currencyCode shipsToCountries currencySettings(first: 50) { nodes { currencyCode enabled } } }\n      }": {return: SettingsCheckoutShopQuery, variables: SettingsCheckoutShopQueryVariables},
  "#graphql\n      query SettingsChannels($after: String, $query: String) {\n        orders(first: 250, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {\n          pageInfo { hasNextPage endCursor }\n          nodes { sourceName app { name } }\n        }\n      }": {return: SettingsChannelsQuery, variables: SettingsChannelsQueryVariables},
  "#graphql\n      query SettingsTimezone { shop { ianaTimezone } }": {return: SettingsTimezoneQuery, variables: SettingsTimezoneQueryVariables},
  "#graphql\n      query SettingsTrackingShop { shop { primaryDomain { host } } }": {return: SettingsTrackingShopQuery, variables: SettingsTrackingShopQueryVariables},
  "#graphql\n      query PlanVolume($query: String) { ordersCount(query: $query, limit: null) { count } }": {return: PlanVolumeQuery, variables: PlanVolumeQueryVariables},
  "#graphql\n      query SplitTestShop { shop { currencyCode } }": {return: SplitTestShopQuery, variables: SplitTestShopQueryVariables},
  "#graphql\n      query StrategyMarkets {\n        markets(first: 50) {\n          nodes {\n            name\n            status\n            currencySettings { baseCurrency { currencyCode } }\n            conditions {\n              regionsCondition {\n                regions(first: 250) { nodes { ... on MarketRegionCountry { code } } }\n              }\n            }\n          }\n        }\n      }": {return: StrategyMarketsQuery, variables: StrategyMarketsQueryVariables},
  "#graphql\n      query StrategySegments {\n        segments(first: 100) { nodes { id name } }\n      }": {return: StrategySegmentsQuery, variables: StrategySegmentsQueryVariables},
  "#graphql\n      query StrategyProductTags {\n        productTags(first: 250) { nodes }\n      }": {return: StrategyProductTagsQuery, variables: StrategyProductTagsQueryVariables},
  "#graphql\n      query StrategyProductTypes {\n        productTypes(first: 250) { nodes }\n      }": {return: StrategyProductTypesQuery, variables: StrategyProductTypesQueryVariables},
  "#graphql\n      query StrategyProductMetafieldDefs {\n        metafieldDefinitions(first: 100, ownerType: PRODUCT) {\n          nodes { name namespace key type { name } }\n        }\n      }": {return: StrategyProductMetafieldDefsQuery, variables: StrategyProductMetafieldDefsQueryVariables},
  "#graphql\n      query StrategyEditorShop { shop { currencyCode shipsToCountries ianaTimezone } }": {return: StrategyEditorShopQuery, variables: StrategyEditorShopQueryVariables},
  "#graphql\n      query StrategyModulePrices($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id title price product { id options { name } } } } }": {return: StrategyModulePricesQuery, variables: StrategyModulePricesQueryVariables},
  "#graphql\n      query StrategyPreviewSamples {\n        products(first: 3, query: \"status:active\", sortKey: UPDATED_AT, reverse: true) {\n          nodes {\n            id\n            title\n            featuredMedia { preview { image { url(transform: { maxWidth: 120, maxHeight: 120 }) } } }\n            variants(first: 1) { nodes { id price } }\n          }\n        }\n      }": {return: StrategyPreviewSamplesQuery, variables: StrategyPreviewSamplesQueryVariables},
  "#graphql\n      query StrategyAnalyticsShop { shop { currencyCode } }": {return: StrategyAnalyticsShopQuery, variables: StrategyAnalyticsShopQueryVariables},
  "#graphql\n      query StrategiesShop { shop { currencyCode } }": {return: StrategiesShopQuery, variables: StrategiesShopQueryVariables},
  "#graphql\n    query TrackOrder($query: String!) {\n      orders(first: 5, query: $query) {\n        nodes {\n          id\n          name\n          email\n          customer { id }\n          createdAt\n          cancelledAt\n          displayFinancialStatus\n          displayFulfillmentStatus\n          totalPriceSet { presentmentMoney { amount currencyCode } }\n          shippingAddress { city countryCodeV2 }\n          lineItems(first: 20) {\n            nodes {\n              title\n              variantTitle\n              currentQuantity\n              product { id }\n              image { url(transform: { maxWidth: 120, maxHeight: 120 }) }\n            }\n          }\n          fulfillments(first: 10) {\n            displayStatus\n            estimatedDeliveryAt\n            deliveredAt\n            inTransitAt\n            trackingInfo(first: 1) { company number url }\n          }\n        }\n      }\n    }": {return: TrackOrderQuery, variables: TrackOrderQueryVariables},
}

interface GeneratedMutationTypes {
  "#graphql\n      mutation CheckoutStrategyDiscountDelete($id: ID!) {\n        discountCodeDelete(id: $id) { deletedCodeDiscountId userErrors { field message } }\n      }": {return: CheckoutStrategyDiscountDeleteMutation, variables: CheckoutStrategyDiscountDeleteMutationVariables},
  "#graphql\n    mutation CheckoutStrategyDiscountCreate($discount: DiscountCodeBasicInput!) {\n      discountCodeBasicCreate(basicCodeDiscount: $discount) {\n        codeDiscountNode { id }\n        userErrors { field message }\n      }\n    }": {return: CheckoutStrategyDiscountCreateMutation, variables: CheckoutStrategyDiscountCreateMutationVariables},
  "#graphql\n    mutation ForgottenCodeStoreCredit($id: ID!, $credit: StoreCreditAccountCreditInput!) {\n      storeCreditAccountCredit(id: $id, creditInput: $credit) {\n        storeCreditAccountTransaction { id }\n        userErrors { field message }\n      }\n    }": {return: ForgottenCodeStoreCreditMutation, variables: ForgottenCodeStoreCreditMutationVariables},
  "#graphql\n    mutation ForgottenCodeRefund($input: RefundInput!) {\n      refundCreate(input: $input) {\n        refund { id }\n        userErrors { field message }\n      }\n    }": {return: ForgottenCodeRefundMutation, variables: ForgottenCodeRefundMutationVariables},
  "#graphql\n    mutation CustomerUpdateShipping($input: OrderInput!) {\n      orderUpdate(input: $input) {\n        order { id }\n        userErrors { field message }\n      }\n    }": {return: CustomerUpdateShippingMutation, variables: CustomerUpdateShippingMutationVariables},
  "#graphql\n    mutation CustomerEditBegin($id: ID!) {\n      orderEditBegin(id: $id) {\n        calculatedOrder {\n          id\n          lineItems(first: 50) { nodes { id quantity } }\n        }\n        userErrors { field message }\n      }\n    }": {return: CustomerEditBeginMutation, variables: CustomerEditBeginMutationVariables},
  "#graphql\n      mutation CustomerEditSetQty($id: ID!, $lineItemId: ID!, $quantity: Int!) {\n        orderEditSetQuantity(id: $id, lineItemId: $lineItemId, quantity: $quantity, restock: true) {\n          calculatedOrder { id }\n          userErrors { field message }\n        }\n      }": {return: CustomerEditSetQtyMutation, variables: CustomerEditSetQtyMutationVariables},
  "#graphql\n    mutation CustomerEditCommit($id: ID!) {\n      orderEditCommit(id: $id, notifyCustomer: true, staffNote: \"Edited by customer via Amplio\") {\n        order { id }\n        userErrors { field message }\n      }\n    }": {return: CustomerEditCommitMutation, variables: CustomerEditCommitMutationVariables},
  "#graphql\n    mutation CustomerAddBegin($id: ID!) {\n      orderEditBegin(id: $id) {\n        calculatedOrder { id }\n        userErrors { field message }\n      }\n    }": {return: CustomerAddBeginMutation, variables: CustomerAddBeginMutationVariables},
  "#graphql\n      mutation CustomerAddVariant($id: ID!, $variantId: ID!, $quantity: Int!) {\n        orderEditAddVariant(id: $id, variantId: $variantId, quantity: $quantity, allowDuplicates: true) {\n          calculatedLineItem { id title variantTitle }\n          userErrors { field message }\n        }\n      }": {return: CustomerAddVariantMutation, variables: CustomerAddVariantMutationVariables},
  "#graphql\n        mutation CustomerAddDiscount($id: ID!, $lineItemId: ID!, $discount: OrderEditAppliedDiscountInput!) {\n          orderEditAddLineItemDiscount(id: $id, lineItemId: $lineItemId, discount: $discount) {\n            calculatedLineItem { id }\n            userErrors { field message }\n          }\n        }": {return: CustomerAddDiscountMutation, variables: CustomerAddDiscountMutationVariables},
  "#graphql\n    mutation CustomerAddCommit($id: ID!) {\n      orderEditCommit(id: $id, notifyCustomer: true, staffNote: \"Product added by customer via Amplio\") {\n        order {\n          statusPageUrl\n          totalOutstandingSet { presentmentMoney { amount currencyCode } }\n          paymentCollectionDetails { additionalPaymentCollectionUrl }\n        }\n        userErrors { field message }\n      }\n    }": {return: CustomerAddCommitMutation, variables: CustomerAddCommitMutationVariables},
  "#graphql\n    mutation CustomerCancelOrder($orderId: ID!, $staffNote: String) {\n      orderCancel(\n        orderId: $orderId\n        reason: CUSTOMER\n        refundMethod: { originalPaymentMethodsRefund: true }\n        restock: true\n        notifyCustomer: true\n        staffNote: $staffNote\n      ) {\n        job { id }\n        orderCancelUserErrors { field message code }\n      }\n    }": {return: CustomerCancelOrderMutation, variables: CustomerCancelOrderMutationVariables},
  "#graphql\n    mutation CustomerUpdateContact($input: OrderInput!) {\n      orderUpdate(input: $input) {\n        order { id }\n        userErrors { field message }\n      }\n    }": {return: CustomerUpdateContactMutation, variables: CustomerUpdateContactMutationVariables},
  "#graphql\n    mutation ThankYouEditBegin($id: ID!) {\n      orderEditBegin(id: $id) {\n        calculatedOrder { id lineItems(first: 50) { nodes { id quantity } } }\n        userErrors { field message }\n      }\n    }": {return: ThankYouEditBeginMutation, variables: ThankYouEditBeginMutationVariables},
  "#graphql\n    mutation ThankYouSetQty($id: ID!, $lineItemId: ID!, $quantity: Int!) {\n      orderEditSetQuantity(id: $id, lineItemId: $lineItemId, quantity: $quantity, restock: true) {\n        calculatedOrder { id }\n        userErrors { field message }\n      }\n    }": {return: ThankYouSetQtyMutation, variables: ThankYouSetQtyMutationVariables},
  "#graphql\n    mutation ThankYouEditCommit($id: ID!, $note: String) {\n      orderEditCommit(id: $id, notifyCustomer: true, staffNote: $note) {\n        order {\n          statusPageUrl\n          totalOutstandingSet { presentmentMoney { amount currencyCode } }\n          paymentCollectionDetails { additionalPaymentCollectionUrl }\n        }\n        userErrors { field message }\n      }\n    }": {return: ThankYouEditCommitMutation, variables: ThankYouEditCommitMutationVariables},
  "#graphql\n    mutation ThankYouSwapAdd($id: ID!, $variantId: ID!, $quantity: Int!) {\n      orderEditAddVariant(id: $id, variantId: $variantId, quantity: $quantity, allowDuplicates: true) {\n        calculatedLineItem { id }\n        userErrors { field message }\n      }\n    }": {return: ThankYouSwapAddMutation, variables: ThankYouSwapAddMutationVariables},
  "#graphql\n      mutation ThankYouUpsellDiscountDelete($id: ID!) {\n        discountCodeDelete(id: $id) {\n          deletedCodeDiscountId\n          userErrors { field message }\n        }\n      }": {return: ThankYouUpsellDiscountDeleteMutation, variables: ThankYouUpsellDiscountDeleteMutationVariables},
  "#graphql\n    mutation ThankYouUpsellDiscountCreate($discount: DiscountCodeBasicInput!) {\n      discountCodeBasicCreate(basicCodeDiscount: $discount) {\n        codeDiscountNode { id }\n        userErrors { field message }\n      }\n    }": {return: ThankYouUpsellDiscountCreateMutation, variables: ThankYouUpsellDiscountCreateMutationVariables},
}
declare module '@shopify/admin-api-client' {
  type InputMaybe<T> = AdminTypes.InputMaybe<T>;
  interface AdminQueries extends GeneratedQueryTypes {}
  interface AdminMutations extends GeneratedMutationTypes {}
}
