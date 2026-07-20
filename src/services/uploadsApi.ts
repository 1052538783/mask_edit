export interface UploadReferenceResult {
  cosUrl: string;
  key: string;
  cosKey: string;
}

async function parse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.code !== 0) throw new Error(data?.message || `上传接口失败 (${response.status})`);
  return data.data as T;
}

export async function uploadReferenceToCos(input: { base64: string; mimeType: string }): Promise<UploadReferenceResult> {
  const response = await fetch('/api/uploads/reference', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parse<UploadReferenceResult>(response);
}
