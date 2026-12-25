import type { QueueItem, QueueItemOperationStatus } from '../types/comundoc.ts';
import type { ComunDocBackendClient } from './convexClient.ts';
import type { DeviceAuthService } from './deviceAuth.ts';
import { buildImportPayload, getDocumentId, getVersionId } from './validation.ts';

export interface ItemProgressUpdate {
  operationStatus: QueueItemOperationStatus;
  progressLabel: string;
  progressPercent: number;
  operationMessage?: string;
  savedDocumentId?: string;
  savedVersionId?: string;
  savedSectionCount?: number;
  verifiedAfterWrite?: boolean;
}

export async function processSaveDraftForItem(params: {
  client: ComunDocBackendClient;
  deviceAuth: DeviceAuthService;
  sessionToken: string;
  item: QueueItem;
  onProgress: (update: ItemProgressUpdate) => void;
}): Promise<{
  documentId: string;
  versionId: string;
  sectionCount: number;
  verified: boolean;
}> {
  const { client, deviceAuth, sessionToken, item, onProgress } = params;

  if (!item.parseResult || item.parseResult.sections.length === 0) {
    throw new Error('No hay secciones válidas para importar.');
  }

  // Re-verificar duplicado antes de escribir (salvo si ya se guardó en este mismo lote)
  if (!item.savedVersionId) {
    onProgress({
      operationStatus: 'subiendo',
      progressLabel: 'Verificando huella SHA-256...',
      progressPercent: 10,
    });
    const dupCheck = await client.checkDuplicateFingerprint({
      sessionToken,
      contentSha256: item.contentSha256,
      sourceFileSha256: item.sourceFileSha256,
    });
    if (dupCheck.isDuplicate) {
      throw new Error(
        'Duplicado detectado en Convex. Se bloqueó la importación para evitar sobrescrituras.'
      );
    }
  }

  // Paso 1: Solicitar URL firmada (operationGrant fresco) y subir archivo TXT original
  let storageId: string | undefined;
  if (item.rawBytes && item.rawBytes.byteLength > 0) {
    onProgress({
      operationStatus: 'subiendo',
      progressLabel: 'Firmando solicitud de subida...',
      progressPercent: 25,
    });
    const uploadUrl = await deviceAuth.authorizedGenerateSourceUploadUrl({
      sessionToken,
      mimeType: 'text/plain',
      sizeBytes: item.fileSizeBytes,
    });

    onProgress({
      operationStatus: 'subiendo',
      progressLabel: 'Subiendo TXT original...',
      progressPercent: 45,
    });
    storageId = await client.uploadSourceTextFile(uploadUrl, item.rawBytes);
  }

  // Paso 2: Firmar y ejecutar importación siempre como borrador
  onProgress({
    operationStatus: 'importando',
    progressLabel: 'Firmando importación documental...',
    progressPercent: 70,
  });

  const payload = buildImportPayload({
    sessionToken,
    metadata: item.metadata,
    sections: item.parseResult.sections.map((s) => ({
      orderIndex: s.orderIndex,
      heading: s.heading,
      body: s.body,
      pageReference: s.pageReference,
      hierarchyLevel: s.hierarchyLevel,
    })),
    status: 'borrador',
    sourceFileStorageId: storageId,
    sourceFileName: item.fileName,
    sourceFileSizeBytes: item.fileSizeBytes,
    sourceFileSha256: item.sourceFileSha256,
    contentSha256: item.contentSha256,
    detectedPageCount: item.parseResult.pageCount,
  });

  const imported =
    await deviceAuth.authorizedImportDocumentWithSections(payload);

  // Paso 3: Verificación por lectura de documento y versiones
  onProgress({
    operationStatus: 'importando',
    progressLabel: 'Verificando borrador en el servidor...',
    progressPercent: 90,
    savedDocumentId: imported.documentId,
    savedVersionId: imported.versionId,
    savedSectionCount: imported.sectionCount,
  });

  const [docs, versions] = await Promise.all([
    client.listDocuments({ sessionToken }),
    client.listVersionsByDocument({
      sessionToken,
      documentId: imported.documentId,
    }),
  ]);

  const docFound = docs.some((d) => getDocumentId(d) === imported.documentId);
  const verFound = versions.some((v) => getVersionId(v) === imported.versionId);
  const verified = docFound && verFound;

  onProgress({
    operationStatus: 'borrador_guardado',
    progressLabel: verified ? 'Borrador guardado y verificado' : 'Borrador guardado',
    progressPercent: 100,
    savedDocumentId: imported.documentId,
    savedVersionId: imported.versionId,
    savedSectionCount: imported.sectionCount,
    verifiedAfterWrite: verified,
    operationMessage: verified
      ? `Guardado como borrador (${imported.sectionCount} secciones) y confirmado en el servidor.`
      : `Importado (${imported.sectionCount} secciones); no se pudo confirmar aún en la lectura de versiones.`,
  });

  return {
    documentId: imported.documentId,
    versionId: imported.versionId,
    sectionCount: imported.sectionCount,
    verified,
  };
}

export async function processPublishForItem(params: {
  client: ComunDocBackendClient;
  deviceAuth: DeviceAuthService;
  sessionToken: string;
  item: QueueItem;
  onProgress: (update: ItemProgressUpdate) => void;
}): Promise<{
  documentId: string;
  versionId: string;
  verified: boolean;
}> {
  const { client, deviceAuth, sessionToken, item, onProgress } = params;

  let documentId = item.savedDocumentId;
  let versionId = item.savedVersionId;

  if (!documentId || !versionId) {
    const draft = await processSaveDraftForItem({
      client,
      deviceAuth,
      sessionToken,
      item,
      onProgress: (u) => {
        onProgress({
          ...u,
          progressPercent: Math.round(u.progressPercent * 0.6),
        });
      },
    });
    documentId = draft.documentId;
    versionId = draft.versionId;
  }

  onProgress({
    operationStatus: 'publicando',
    progressLabel: 'Firmando publicación de versión...',
    progressPercent: 75,
    savedDocumentId: documentId,
    savedVersionId: versionId,
  });

  await deviceAuth.authorizedPublishVersion({
    sessionToken,
    documentId,
    versionId,
  });

  onProgress({
    operationStatus: 'publicando',
    progressLabel: 'Verificando publicación...',
    progressPercent: 92,
    savedDocumentId: documentId,
    savedVersionId: versionId,
  });

  const [docs, versions] = await Promise.all([
    client.listDocuments({ sessionToken }),
    client.listVersionsByDocument({ sessionToken, documentId }),
  ]);

  const docRecord = docs.find((d) => getDocumentId(d) === documentId);
  const verRecord = versions.find((v) => getVersionId(v) === versionId);
  const verified = Boolean(
    verRecord?.status === 'publicado' || docRecord?.status === 'publicado'
  );

  onProgress({
    operationStatus: 'publicado',
    progressLabel: verified ? 'Publicado y verificado' : 'Publicado',
    progressPercent: 100,
    savedDocumentId: documentId,
    savedVersionId: versionId,
    verifiedAfterWrite: verified,
    operationMessage: verified
      ? 'Versión publicada y confirmada para sincronización en ComunDoc Android.'
      : 'Versión publicada; actualiza el catálogo para confirmar el estado final.',
  });

  return {
    documentId,
    versionId,
    verified,
  };
}
