import { defineConfig } from "vite";
// GitHub Pagesのリポジトリ配下で使える相対パスと、公開元のdocsを指定する。
export default defineConfig({ base: "./", build: { outDir: "docs" } });
