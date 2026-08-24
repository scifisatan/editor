/**
 * Thin bridge module for editor UI: re-exports the store, the media file
 * registry accessor and a stable ExportService singleton.
 */
import { useEditorStore } from "./editorStore";
import { getFileForAsset } from "./editorStore";
import { ExportService } from "../media/export/ExportService";

export const exportServiceInstance = new ExportService();
export { useEditorStore, getFileForAsset };
