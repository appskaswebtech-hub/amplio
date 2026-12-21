import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

/**
 * Content block pages → Image field: the store's Shopify Files images and
 * uploading a new one.
 *   GET  ?q=                         → { files: [{ id, url, name, alt }] } (newest first)
 *   POST { intent: "stage", filename, mimeType, fileSize }
 *        → { target: { url, resourceUrl, parameters } }  (the browser uploads the file there)
 *   POST { intent: "create", resourceUrl, alt }
 *        → { file: { id, url, name, alt } } once Shopify has processed it
 */

export interface StoreFile {
  id: string;
  url: string;
  name: string;
  alt: string;
}

const nameOf = (url: string) => decodeURIComponent(url.split("/").pop()?.split("?")[0] ?? "image");

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const q = (new URL(request.url).searchParams.get("q") ?? "")
    .replace(/["\\()]/g, "")
    .trim()
    .slice(0, 80);
  try {
    const res = await admin.graphql(
      `#graphql
      query BlockFiles($first: Int!, $query: String) {
        files(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
          nodes {
            id
            alt
            fileStatus
            ... on MediaImage { image { url width height } }
          }
        }
      }`,
      { variables: { first: 60, query: `media_type:IMAGE status:READY${q ? ` ${q}` : ""}` } },
    );
    const json = await res.json();
    type Node = { id: string; alt?: string | null; image?: { url: string } | null };
    const files: StoreFile[] = ((json.data?.files?.nodes ?? []) as Node[])
      .filter((n) => n.image?.url)
      .map((n) => ({ id: n.id, url: n.image!.url, name: nameOf(n.image!.url), alt: n.alt ?? "" }));
    return Response.json({ files, error: "" });
  } catch (e) {
    console.error("block files", e);
    return Response.json({
      files: [] as StoreFile[],
      error: "Amplio can't read your Files yet. Open the app again and accept the new permission.",
    });
  }
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const body = (await request.json().catch(() => ({}))) as {
    intent?: string;
    filename?: string;
    mimeType?: string;
    fileSize?: number;
    resourceUrl?: string;
    alt?: string;
  };
  const fail = (error: string) => Response.json({ ok: false, error }, { status: 400 });

  if (body.intent === "stage") {
    const mimeType = String(body.mimeType ?? "");
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(mimeType)) return fail("Upload a PNG, JPG, GIF, WebP or SVG image.");
    const size = Math.round(Number(body.fileSize) || 0);
    if (size <= 0 || size > 20_000_000) return fail("Images can be up to 20 MB.");
    const filename = String(body.filename ?? "image").replace(/[^\w.\- ]/g, "").slice(0, 120) || "image";
    const res = await admin.graphql(
      `#graphql
      mutation BlockStage($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets { url resourceUrl parameters { name value } }
          userErrors { field message }
        }
      }`,
      { variables: { input: [{ filename, mimeType, httpMethod: "POST", resource: "IMAGE", fileSize: String(size) }] } },
    );
    const json = await res.json();
    const r = json.data?.stagedUploadsCreate;
    if (r?.userErrors?.length) return fail(r.userErrors[0].message);
    const target = r?.stagedTargets?.[0];
    return target ? Response.json({ ok: true, target }) : fail("Shopify didn't accept the upload. Please try again.");
  }

  if (body.intent === "create") {
    const resourceUrl = String(body.resourceUrl ?? "");
    if (!/^https:\/\/\S+$/.test(resourceUrl)) return fail("The upload didn't finish. Please try again.");
    const alt = String(body.alt ?? "").slice(0, 200);
    const res = await admin.graphql(
      `#graphql
      mutation BlockFileCreate($files: [FileCreateInput!]!) {
        fileCreate(files: $files) {
          files { id fileStatus ... on MediaImage { image { url } } }
          userErrors { field message }
        }
      }`,
      { variables: { files: [{ originalSource: resourceUrl, contentType: "IMAGE", alt }] } },
    );
    const json = await res.json();
    const r = json.data?.fileCreate;
    if (r?.userErrors?.length) return fail(r.userErrors[0].message);
    const id = r?.files?.[0]?.id as string | undefined;
    if (!id) return fail("Shopify didn't save the image. Please try again.");
    // Shopify processes the image for a moment before it has a URL.
    for (let i = 0; i < 15; i++) {
      const check = await admin.graphql(
        `#graphql
        query BlockFileReady($id: ID!) {
          node(id: $id) { ... on MediaImage { id fileStatus alt image { url } } }
        }`,
        { variables: { id } },
      );
      const node = (await check.json()).data?.node as
        | { fileStatus?: string; alt?: string | null; image?: { url: string } | null }
        | undefined;
      if (node?.fileStatus === "FAILED") return fail("Shopify couldn't process this image. Try another file.");
      if (node?.image?.url)
        return Response.json({
          ok: true,
          file: { id, url: node.image.url, name: nameOf(node.image.url), alt: node.alt ?? alt } satisfies StoreFile,
        });
      await new Promise((r2) => setTimeout(r2, 1000));
    }
    return fail("The image is still processing. Check Content → Files in a minute.");
  }

  return fail("Unknown request.");
};
