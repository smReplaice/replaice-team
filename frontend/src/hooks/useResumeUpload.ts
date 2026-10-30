import { api, apiError } from '../api/client';

/** Upload a resume (PDF/DOCX) privately to S3 and attach it to a candidate. */
export async function uploadResume(file: File, candidateId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const presign = await api.post('/uploads/presign', {
      fileName: file.name,
      contentType: file.type,
      purpose: 'documents',
      context: `resume-${candidateId}`,
    });
    if (presign.data.url) {
      await fetch(presign.data.url, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
    }
    await api.post(`/recruitment/candidates/${candidateId}/resume`, {
      fileName: file.name,
      storageKey: presign.data.key,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: apiError(e) };
  }
}
