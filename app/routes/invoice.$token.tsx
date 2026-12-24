import type { LoaderFunctionArgs } from "react-router";
import { getSettings } from "../models/settings.server";
import { loadInvoice, logInvoiceDownload, renderInvoiceHtml, verifyInvoiceToken } from "../lib/invoice.server";

/**
 * The printable invoice a customer opens from "Download invoice" on the order status
 * page. Public, so the link itself is the key: signed for one order, valid for an hour.
 * Every request counts as a download (Analytics: Invoice Downloads).
 */
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const gone = () =>
    new Response("This invoice link has expired. Open your order page and choose Download invoice again.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  const signed = verifyInvoiceToken(params.token ?? "");
  if (!signed) return gone();
  const settings = await getSettings(signed.shop);
  if (!settings.allowInvoiceDownload) return gone();
  const data = await loadInvoice(signed.shop, signed.orderId, settings).catch((e) => {
    console.error("invoice load failed", e);
    return null;
  });
  if (!data) return gone();
  if (request.method === "GET") await logInvoiceDownload(signed.shop, signed.orderId, data.order.name);
  return new Response(renderInvoiceHtml(data), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    },
  });
};
