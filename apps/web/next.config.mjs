/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@ipo/engine"],
  serverExternalPackages: ["@electric-sql/pglite", "pdfkit"],
  // pdfkit loads its fonts/data at run time; make sure the deployed function ships them.
  outputFileTracingIncludes: { "/ipos/[id]/pdf": ["../../node_modules/pdfkit/js/**/*"] },
};
export default nextConfig;
