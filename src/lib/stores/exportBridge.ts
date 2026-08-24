/**
 * Thin bridge module for editor UI: re-exports the store, the media file
 * registry accessor and a stable ExportService singleton.
 */
import { useEditorStore } from "./editorStore";
import { mediaLibrary } from "../editor/services/mediaLibrary";
import { ExportService } from "../media/export/ExportService";

export const exportServiceInstance = new ExportService();
export { useEditorStore };
export const getFileForAsset = (assetId: string) => mediaLibrary.getFile(assetId);
