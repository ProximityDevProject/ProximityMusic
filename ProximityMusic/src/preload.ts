import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("music", {
  run: (op: string, index: number) => ipcRenderer.invoke("run", op, index),
  cancel: () => ipcRenderer.send("cancel"),
  status: (cb: (status: unknown) => void) =>
    ipcRenderer.on("status", (_, status) => cb(status)),
});
