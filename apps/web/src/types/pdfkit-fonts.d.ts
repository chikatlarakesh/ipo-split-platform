declare module "pdfkit" {
  export function registerStdFonts(...fonts: unknown[]): void;
}
declare module "pdfkit/standard-fonts/Helvetica" {
  const font: unknown;
  export default font;
}
declare module "pdfkit/standard-fonts/HelveticaBold" {
  const font: unknown;
  export default font;
}
