import { assertOwnerCode, assertUploadCode } from "../../../../lib/evidence.js";
import { preview } from "../../../../lib/mobile-offer.mjs";
import { createNativeBufferChannelVerifier } from "../../../../lib/buffer-native-channel-binding.mjs";

const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
export async function POST(request) {
  const authorization = request.headers.get("authorization") || "";
  const code = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  try {
    try {
      assertOwnerCode(code);
    } catch {
      assertUploadCode(code);
    }
  } catch {
    return reply({ error: "Unauthorized" }, 401);
  }
  let plan;
  try {
    plan = preview(await request.json(), process.env.NEXT_PUBLIC_EPN_CAMPID);
  } catch {
    return reply({ error: "Check the title and captions. Remove links and markup." }, 400);
  }
  // Both accounts are server-pinned. No user-selected provider IDs or mutations.
  const env = process.env;
  const youtube = { id: env.BLINDBOX_NATIVE_YOUTUBE_ID, serviceId: env.BLINDBOX_NATIVE_YOUTUBE_CHANNEL };
  const tiktok = { id: env.BLINDBOX_NATIVE_TIKTOK_ID, externalLink: env.BLINDBOX_NATIVE_TIKTOK_PROFILE };
  try {
    const verify = createNativeBufferChannelVerifier({
      token: env.BLINDBOX_NATIVE_BUFFER_TOKEN,
      organizationId: env.BLINDBOX_NATIVE_BUFFER_ORGANIZATION_ID,
      youtube,
      tiktok,
    });
    const result = await verify({ destination: youtube.id, channelId: youtube.id });
    if (result.verified === true)
      return reply({ ...plan, accounts: { youtube: youtube.serviceId, tiktok: tiktok.externalLink } });
  } catch {
    /* No account may be presumed from a title or a prior upload. */
  }
  return reply({ ...plan, accounts: null });
}
