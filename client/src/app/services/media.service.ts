import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, defer, from, of, concat } from 'rxjs';
import { switchMap, catchError, map, concatMap } from 'rxjs/operators';
import { environment } from '../../environments/environment';

export interface MediaUploadResult {
  key: string;
  url: string;
  type: 'image' | 'video';
}

/** Порог размера (байт): выше — чанковая загрузка. Видео всегда чанкуем (избегаем 413). */
const CHUNKED_UPLOAD_THRESHOLD = 1024 * 1024; // 1 MB

/** Размер одного чанка (1 MB — укладывается в лимиты прокси). Бэкенд возвращает chunkSize в upload-init. */
const CHUNK_SIZE = 1024 * 1024; // 1 MB

export interface ResumableUploadProgress {
  progress: number; // 0..1
  loaded: number;
  total: number;
  result?: MediaUploadResult;
  error?: string;
}

@Injectable({ providedIn: 'root' })
export class MediaService {
  private api = environment.apiUrl;

  constructor(private http: HttpClient) {}

  /** Обычная загрузка одним запросом (для маленьких файлов). */
  upload(file: File, conversationId?: string): Observable<MediaUploadResult> {
    const form = new FormData();
    form.append('file', file);
    if (conversationId) {
      form.append('conversationId', conversationId);
    }
    return this.http.post<MediaUploadResult>(`${this.api}/media/upload`, form);
  }

  /**
   * Чанковая загрузка с прогрессом и возможностью возобновления.
   * Эмитит прогресс после каждого чанка; в конце — result.
   * Для возобновления передай сохранённый uploadId (например из sessionStorage).
   */
  uploadResumable(
    file: File,
    conversationId?: string,
    savedUploadId?: string | null,
  ): Observable<ResumableUploadProgress> {
    const total = file.size;

    return defer(() => {
      type State = { uploadId: string; uploadedPartIndices: number[]; chunkSize: number };
      let state: State;

      const initOrResume = (): Observable<State> => {
        if (savedUploadId) {
          return this.http
            .get<{ uploadedPartIndices?: number[]; error?: string }>(
              `${this.api}/media/upload-status`,
              { params: { uploadId: savedUploadId } },
            )
            .pipe(
              map((res) => {
                if (res.error) throw new Error(res.error);
                return {
                  uploadId: savedUploadId,
                  uploadedPartIndices: res.uploadedPartIndices ?? [],
                  chunkSize: CHUNK_SIZE,
                };
              }),
            );
        }
        return this.http
          .post<{ uploadId: string; key: string; chunkSize: number }>(
            `${this.api}/media/upload-init`,
            {
              filename: file.name,
              mimeType: file.type || 'application/octet-stream',
              totalSize: total,
              conversationId: conversationId ?? undefined,
            },
          )
          .pipe(
            map((res) => ({
              uploadId: res.uploadId,
              uploadedPartIndices: [] as number[],
              chunkSize: res.chunkSize && res.chunkSize > 0 ? res.chunkSize : CHUNK_SIZE,
            })),
          );
      };

      return initOrResume().pipe(
        switchMap((s) => {
          state = s;
          const totalChunks = Math.ceil(total / state.chunkSize);
          const needUpload = Array.from({ length: totalChunks }, (_, i) => i).filter(
            (i) => !state.uploadedPartIndices.includes(i),
          );

          if (needUpload.length === 0) {
            return this.http
              .post<MediaUploadResult>(`${this.api}/media/upload-complete`, {
                uploadId: state.uploadId,
              })
              .pipe(
                map((result) => ({
                  progress: 1,
                  loaded: total,
                  total,
                  result,
                })),
              );
          }

          const uploadOne = (partIndex: number): Observable<ResumableUploadProgress> => {
            const start = partIndex * state.chunkSize;
            const end = Math.min(start + state.chunkSize, total);
            const blob = file.slice(start, end);
            const form = new FormData();
            form.append('uploadId', state.uploadId);
            form.append('partIndex', String(partIndex));
            form.append('chunk', blob);
            return this.http.post<{ uploadedParts: number[] }>(`${this.api}/media/upload-chunk`, form).pipe(
              map((res) => {
                const uploadedCount = res.uploadedParts?.length ?? state.uploadedPartIndices.length + 1;
                const loaded = Math.min(uploadedCount * state.chunkSize, total);
                return {
                  progress: loaded / total,
                  loaded,
                  total,
                };
              }),
            );
          };

          const chunkProgresses$ = from(needUpload).pipe(
            concatMap((partIndex) => uploadOne(partIndex)),
          );

          const complete$ = this.http
            .post<MediaUploadResult>(`${this.api}/media/upload-complete`, {
              uploadId: state.uploadId,
            })
            .pipe(
              map((result) => ({
                progress: 1,
                loaded: total,
                total,
                result,
              })),
            );

          return concat(chunkProgresses$, complete$).pipe(
            catchError((err) =>
              of({
                progress: 0,
                loaded: 0,
                total,
                error: (err?.error?.message || err?.message || 'Ошибка загрузки') as string,
              } as ResumableUploadProgress),
            ),
          );
        }),
      );
    });
  }

  /** Чанковая загрузка для больших файлов и для всех видео (избегаем 413 на прокси). */
  useChunkedUpload(file: File): boolean {
    const isVideo = (file.type || '').toLowerCase().startsWith('video/');
    return isVideo || file.size > CHUNKED_UPLOAD_THRESHOLD;
  }
}
