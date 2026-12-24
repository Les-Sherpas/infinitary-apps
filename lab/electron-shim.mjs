import { createRequire } from "node:module";
const electron = createRequire(import.meta.url)("electron");
const offscreen = process.env.LAB_OFFSCREEN === "1";
class LabBrowserWindow extends electron.BrowserWindow {
  constructor(options = {}) {
    super(offscreen ? { ...options, webPreferences: { ...(options.webPreferences ?? {}), offscreen: true } } : options);
  }
}
export const BrowserWindow = offscreen ? LabBrowserWindow : electron.BrowserWindow;
export const { app, clipboard, nativeImage, net, session } = electron;
export default electron;
