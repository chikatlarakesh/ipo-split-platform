/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@ipo/engine"],
  serverExternalPackages: ["@electric-sql/pglite", "pdfkit"],
};
export default nextConfig;
