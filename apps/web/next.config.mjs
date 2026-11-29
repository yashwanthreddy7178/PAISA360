const apiOrigin = process.env.NEXT_PUBLIC_API_ORIGIN;

if (apiOrigin !== undefined) {
  const url = URL.parse(apiOrigin);

  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    (apiOrigin !== url.origin && apiOrigin !== `${url.origin}/`)
  ) {
    throw new Error("NEXT_PUBLIC_API_ORIGIN must be an HTTP(S) origin.");
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {};

export default nextConfig;
