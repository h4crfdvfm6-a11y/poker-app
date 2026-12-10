import { clubLogo } from "@/lib/club-network";

/** A club's logo badge (approved clubs only). */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const logo = await clubLogo(id);
  if (!logo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "content-type": logo.type,
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
    },
  });
}
