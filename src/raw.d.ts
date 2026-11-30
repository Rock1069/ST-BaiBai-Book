// Vite 的 ?raw 后缀：把文本文件当字符串导入（提示词正文外置在 src/memory/prompts/*.txt）。
declare module '*?raw' {
  const content: string;
  export default content;
}
