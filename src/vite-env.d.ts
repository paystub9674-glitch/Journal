/// <reference types="vite/client" />
/** package.json에 적은 버전 */
declare const __APP__: string;
interface ImportMetaEnv {
  readonly VITE_DBX_API?: string;
  readonly VITE_DBX_CONTENT?: string;
}
declare module 'heavy:dwg' {
  const url: string;
  export default url;
}
declare module 'heavy:pdf' {
  const url: string;
  export default url;
}
declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist';
}
