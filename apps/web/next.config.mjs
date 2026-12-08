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
const nextConfig = {
  // The Financial workspace page was split into Transactions, Income, Budgets and Bills
  // (PFA1-131). Old links land on the Overview; old CSV export links keep their query.
  redirects() {
    return [
      { source: "/finance", destination: "/overview", permanent: true },
      {
        source: "/finance/export",
        destination: "/reports/export",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
