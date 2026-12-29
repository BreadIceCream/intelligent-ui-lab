type FileKind = 'summary' | 'replay';
type SaveOptions = {
  suggestedName: string;
  types: Array<{ description: string; accept: Record<string, string[]> }>;
};
type SaveWindow = Window & { showSaveFilePicker?: (options: SaveOptions) => Promise<FileSystemFileHandle> };

export function supportsExperimentSavePicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as SaveWindow).showSaveFilePicker === 'function';
}

function downloadJson(fileName: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export async function saveExperimentFile(kind: FileKind, serialize: () => string): Promise<void> {
  const browser = window as SaveWindow;
  const fileName = `iui-experiment-${kind}.json`;
  const contents = () => new Blob([serialize()], { type: 'application/json' });
  if (typeof browser.showSaveFilePicker !== 'function') {
    downloadJson(fileName, contents());
    return;
  }

  let handle: FileSystemFileHandle;
  try {
    // 选择器需要用户激活，先打开，再准备可能较大的 JSON 文件。
    handle = await browser.showSaveFilePicker({
      suggestedName: fileName,
      types: [{ description: 'JSON 文件', accept: { 'application/json': ['.json'] } }],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    throw error;
  }

  const data = contents();
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}
