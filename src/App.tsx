import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CONVEX_DEPLOYMENT_URL,
  LIMITS,
  type AdminSession,
  type AuthorizedDevicesListResult,
  type CatalogDocument,
  type CategoryItem,
  type ConcreteCredentialType,
  type CredentialType,
  type DeviceLimitValue,
  type DocumentStatus,
  type DocumentVersion,
  type EditableDocumentMetadata,
  type KnownCategorySlug,
  type ManifestEntry,
  type QueueItem,
  type StoredSection,
} from './types/comundoc.ts';
import {
  createConvexComunDocClient,
  extractConvexErrorMessage,
} from './lib/convexClient.ts';
import { createIndexedDbDeviceStore } from './lib/deviceStore.ts';
import {
  createDeviceAuthService,
  DeviceAuthError,
} from './lib/deviceAuth.ts';
import type { SecurityGateEvaluation } from './lib/originPolicy.ts';
import {
  buildInitialMetadata,
  decodeUtf8Strict,
  parseDocumentText,
} from './lib/documentParser.ts';
import {
  applyManifestToMetadata,
  findManifestMatch,
  parseManifestJson,
} from './lib/manifest.ts';
import { sha256FromBytes, sha256FromText } from './lib/sha256.ts';
import {
  getDocumentId,
  getVersionId,
  isItemEligibleForSelection,
  validateMetadataAndParse,
} from './lib/validation.ts';
import {
  processPublishForItem,
  processSaveDraftForItem,
} from './lib/publishWorkflow.ts';
import { AppHeader, type AppTab } from './components/AppHeader.tsx';
import { CoverScreen } from './components/CoverScreen.tsx';
import { LoginView } from './components/LoginView.tsx';
import { SecurityView } from './components/SecurityView.tsx';
import { UploadWorkspace } from './components/UploadWorkspace.tsx';
import { CatalogView } from './components/CatalogView.tsx';
import { ConfirmModal } from './components/ConfirmModal.tsx';
import {
  MissingCategoriesModal,
  type CategoryInitProgressEntry,
} from './components/MissingCategoriesModal.tsx';
import {
  computeMissingCategories,
  initializeMissingCategories,
} from './lib/categoriesCatalog.ts';
import { useOnlineStatus } from './lib/useOnlineStatus.ts';
import { usePWAInstall } from './lib/usePWAInstall.ts';

type PendingConfirmAction =
  | { type: 'save_drafts'; itemIds: string[] }
  | { type: 'publish_queue'; itemIds: string[] }
  | {
      type: 'publish_existing_draft';
      document: CatalogDocument;
      version: DocumentVersion;
    }
  | null;

function createLocalId(): string {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getCurrentOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : '';
}

export default function App() {
  const client = useMemo(
    () => createConvexComunDocClient(CONVEX_DEPLOYMENT_URL),
    []
  );
  const deviceAuth = useMemo(
    () =>
      createDeviceAuthService({
        backend: client,
        store: createIndexedDbDeviceStore(),
      }),
    [client]
  );

  const isOnline = useOnlineStatus();
  const pwaInstall = usePWAInstall();

  // Portada discreta inicial (cerrar sesión siempre vuelve aquí)
  const [accessRevealed, setAccessRevealed] = useState(false);

  // Estado fail-closed de seguridad del servidor y del origen
  const [securityGateState, setSecurityGateState] = useState<
    'checking' | 'ready'
  >('checking');
  const [securityGate, setSecurityGate] =
    useState<SecurityGateEvaluation | null>(null);

  // Sesión exclusivamente en memoria (jamás en localStorage / sessionStorage)
  const [session, setSession] = useState<AdminSession | null>(null);
  const [authNotice, setAuthNotice] = useState<string | undefined>(undefined);
  const [authorizedDevices, setAuthorizedDevices] =
    useState<AuthorizedDevicesListResult | null>(null);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [devicesError, setDevicesError] = useState<string | undefined>();

  // Navegación
  const [activeTab, setActiveTab] = useState<AppTab>('upload');

  // Datos remotos
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [categoriesError, setCategoriesError] = useState<string | undefined>();
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catInitBusy, setCatInitBusy] = useState(false);
  const [catInitCompleted, setCatInitCompleted] = useState(false);
  const [catInitProgress, setCatInitProgress] = useState<
    Partial<Record<KnownCategorySlug, CategoryInitProgressEntry>>
  >({});
  const [documents, setDocuments] = useState<CatalogDocument[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | undefined>();
  const [statusFilter, setStatusFilter] = useState<'' | DocumentStatus>('');
  const [categoryFilter, setCategoryFilter] = useState('');

  // Detalle de documento remoto
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [docVersions, setDocVersions] = useState<DocumentVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null
  );
  const [versionSections, setVersionSections] = useState<StoredSection[]>([]);
  const [sectionsLoading, setSectionsLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | undefined>();

  // Cola de carga local
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [manifestFileName, setManifestFileName] = useState<string | undefined>();
  const [manifestEntries, setManifestEntries] = useState<ManifestEntry[]>([]);
  const [manifestError, setManifestError] = useState<string | undefined>();
  const [batchBusy, setBatchBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingConfirmAction>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  const sessionRef = useRef<AdminSession | null>(null);
  sessionRef.current = session;

  const allowedCategorySlugs = useMemo(
    () => categories.map((c) => c.slug),
    [categories]
  );

  const missingCategories = useMemo(
    () => (categoriesLoaded ? computeMissingCategories(categories) : []),
    [categoriesLoaded, categories]
  );

  const missingCategoryLabels = useMemo(
    () => missingCategories.map((c) => `${c.title} (${c.slug})`),
    [missingCategories]
  );

  const verifySecurityGate = useCallback(async () => {
    if (!isOnline) {
      setSecurityGate(null);
      setSecurityGateState('ready');
      return;
    }
    setSecurityGateState('checking');
    const evaluation = await deviceAuth.checkSecurityGate(getCurrentOrigin());
    setSecurityGate(evaluation);
    setSecurityGateState('ready');
  }, [deviceAuth, isOnline]);

  const handleRevealAccess = useCallback(() => {
    setAuthNotice(undefined);
    setAccessRevealed(true);
    void verifySecurityGate();
  }, [verifySecurityGate]);

  const clearSessionToCover = useCallback((notice?: string) => {
    setSession(null);
    setAuthorizedDevices(null);
    setDevicesLoading(false);
    setDevicesError(undefined);
    setCategories([]);
    setCategoriesLoaded(false);
    setCategoriesError(undefined);
    setCatModalOpen(false);
    setCatInitBusy(false);
    setCatInitCompleted(false);
    setCatInitProgress({});
    setDocuments([]);
    setDocsError(undefined);
    setSelectedDocId(null);
    setDocVersions([]);
    setSelectedVersionId(null);
    setVersionSections([]);
    setDetailError(undefined);
    setQueue([]);
    setManifestFileName(undefined);
    setManifestEntries([]);
    setManifestError(undefined);
    setPendingConfirm(null);
    setBannerMessage(null);
    setActiveTab('upload');
    setAuthNotice(notice);
    setAccessRevealed(false);
  }, []);

  const handleSignOut = useCallback(async () => {
    const token = sessionRef.current?.sessionToken;
    clearSessionToCover();
    if (token) {
      try {
        await client.signOut({ sessionToken: token });
      } catch {
        // El token ya se eliminó localmente en memoria.
      }
    }
  }, [client, clearSessionToCover]);

  const checkSessionActive = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return;
    if (Date.now() >= current.expiresAt) {
      clearSessionToCover('Tu sesión ha expirado.');
      return;
    }
    try {
      const status = await client.getSessionStatus({
        sessionToken: current.sessionToken,
      });
      if (
        status?.authenticated === false ||
        status?.valid === false ||
        status?.active === false
      ) {
        clearSessionToCover('Tu sesión ya no es válida en el servidor.');
        return;
      }
      if (
        typeof status?.expiresAt === 'number' &&
        Date.now() >= status.expiresAt
      ) {
        clearSessionToCover('Tu sesión ha expirado.');
      }
    } catch {
      // No cerrar ante error transitorio de red; las operaciones siguientes validarán el token.
    }
  }, [client, clearSessionToCover]);

  useEffect(() => {
    if (!session) return;
    const msLeft = session.expiresAt - Date.now();
    if (msLeft <= 0) {
      clearSessionToCover('Tu sesión ha expirado.');
      return;
    }
    const timeout = window.setTimeout(() => {
      clearSessionToCover('Tu sesión ha expirado.');
    }, Math.min(msLeft, 2_147_000_000));
    const onFocus = () => {
      void checkSessionActive();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('focus', onFocus);
    };
  }, [session, clearSessionToCover, checkSessionActive]);

  // Sin acceso administrativo offline: salir y limpiar memoria ante pérdida de conexión
  useEffect(() => {
    if (!isOnline && session) {
      clearSessionToCover(
        'Se perdió la conexión a internet. Se cerró el panel y se limpió la memoria por seguridad.'
      );
    }
  }, [isOnline, session, clearSessionToCover]);

  useEffect(() => {
    if (isOnline && accessRevealed && !session) {
      void verifySecurityGate();
    }
  }, [isOnline, accessRevealed, session, verifySecurityGate]);

  const loadCategories = useCallback(
    async (sessionToken: string) => {
      setCategoriesError(undefined);
      try {
        const list = await client.listCategories({ sessionToken });
        setCategories(list);
        setCategoriesLoaded(true);
      } catch (err) {
        setCategories([]);
        setCategoriesLoaded(false);
        setCategoriesError(
          `No se pudieron cargar las categorías: ${extractConvexErrorMessage(err)}`
        );
      }
    },
    [client]
  );

  const handleOpenInitializeCategories = useCallback(() => {
    setCatInitCompleted(false);
    setCatInitProgress({});
    setCatModalOpen(true);
  }, []);

  const handleConfirmInitializeCategories = useCallback(async () => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    setCatInitBusy(true);
    setCatInitCompleted(false);

    const results = await initializeMissingCategories({
      existingCategories: categories,
      sessionToken: token,
      upsertCategory: (args) => deviceAuth.authorizedUpsertCategory(args),
      extractErrorMessage: extractConvexErrorMessage,
      onItemStatus: (slug, state, error) => {
        setCatInitProgress((prev) => ({
          ...prev,
          [slug]: { state, error },
        }));
      },
    });

    setCatInitBusy(false);
    setCatInitCompleted(true);
    await loadCategories(token);

    const okCount = results.filter((r) => r.ok).length;
    const errCount = results.filter((r) => !r.ok).length;
    if (results.length > 0) {
      setBannerMessage({
        tone: errCount > 0 ? 'error' : 'ok',
        text: `Inicialización de categorías: ${okCount} creada(s), ${errCount} con error.`,
      });
    }
  }, [categories, deviceAuth, loadCategories]);

  const loadDocuments = useCallback(
    async (
      sessionToken: string,
      opts?: { status?: '' | DocumentStatus; category?: string }
    ) => {
      setDocsLoading(true);
      setDocsError(undefined);
      try {
        const list = await client.listDocuments({
          sessionToken,
          statusFilter: (opts?.status ?? statusFilter) || undefined,
          categorySlug: (opts?.category ?? categoryFilter) || undefined,
        });
        setDocuments(list);
      } catch (err) {
        setDocsError(
          `No se pudo cargar el catálogo: ${extractConvexErrorMessage(err)}`
        );
      } finally {
        setDocsLoading(false);
      }
    },
    [client, statusFilter, categoryFilter]
  );

  const loadAuthorizedDevices = useCallback(
    async (sessionToken: string) => {
      setDevicesLoading(true);
      setDevicesError(undefined);
      try {
        const result = await client.listAuthorizedDevices({ sessionToken });
        setAuthorizedDevices(result);
      } catch (err) {
        setDevicesError(
          `No se pudo cargar la lista de navegadores: ${extractConvexErrorMessage(err)}`
        );
      } finally {
        setDevicesLoading(false);
      }
    },
    [client]
  );

  useEffect(() => {
    if (!session || session.mustChangePassword) return;
    void loadCategories(session.sessionToken);
    void loadDocuments(session.sessionToken);
    void loadAuthorizedDevices(session.sessionToken);
  }, [session, loadCategories, loadDocuments, loadAuthorizedDevices]);

  const handleSignInDevice = async (params: {
    username: string;
    credential: string;
    credentialType: CredentialType;
    confirmEnrollment: boolean;
  }) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error(
        'Sin conexión a internet. Conéctate para autenticar este navegador.'
      );
    }
    setAuthNotice(undefined);
    try {
      const nextSession = await deviceAuth.signInWithDevice({
        username: params.username,
        credential: params.credential,
        credentialType: params.credentialType,
        origin: getCurrentOrigin(),
        confirmEnrollment: params.confirmEnrollment,
      });
      if (!nextSession?.sessionToken) {
        throw new Error('La respuesta de acceso no incluyó un token de sesión.');
      }
      setSession({
        sessionToken: nextSession.sessionToken,
        username: nextSession.username || params.username,
        mustChangePassword: Boolean(nextSession.mustChangePassword),
        expiresAt:
          typeof nextSession.expiresAt === 'number'
            ? nextSession.expiresAt
            : Date.now() + 8 * 60 * 60 * 1000,
        passwordChangedAt: nextSession.passwordChangedAt ?? undefined,
        deviceId: nextSession.deviceId,
        pinConfigured: Boolean(nextSession.pinConfigured),
        passwordConfigured: Boolean(nextSession.passwordConfigured),
      });
    } catch (err) {
      if (err instanceof DeviceAuthError) {
        throw err;
      }
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleRecoverDevice = async (params: {
    username: string;
    credential: string;
    credentialType: CredentialType;
    recoveryKey: string;
  }) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error(
        'Sin conexión a internet. Conéctate para recuperar este navegador.'
      );
    }
    setAuthNotice(undefined);
    try {
      const rotated = await deviceAuth.recoverWithDevice({
        username: params.username,
        credential: params.credential,
        credentialType: params.credentialType,
        origin: getCurrentOrigin(),
        recoveryKey: params.recoveryKey,
      });
      if (!rotated?.sessionToken) {
        throw new Error('La recuperación no devolvió una sesión válida.');
      }
      setSession({
        sessionToken: rotated.sessionToken,
        username: rotated.username || params.username,
        mustChangePassword: Boolean(rotated.mustChangePassword),
        expiresAt:
          typeof rotated.expiresAt === 'number'
            ? rotated.expiresAt
            : Date.now() + 8 * 60 * 60 * 1000,
        passwordChangedAt: rotated.passwordChangedAt ?? undefined,
        deviceId: rotated.deviceId,
        pinConfigured: Boolean(rotated.pinConfigured),
        passwordConfigured: Boolean(rotated.passwordConfigured),
      });
      setBannerMessage({
        tone: 'ok',
        text: 'Navegador recuperado correctamente. El dispositivo anterior y sus sesiones fueron revocados.',
      });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleUpdateCredential = async (params: {
    currentCredential: string;
    currentCredentialType: CredentialType;
    newCredential: string;
    newCredentialType: ConcreteCredentialType;
  }) => {
    if (!session) return;
    try {
      const rotated = await deviceAuth.authorizedUpdateCredential({
        sessionToken: session.sessionToken,
        currentCredential: params.currentCredential,
        currentCredentialType: params.currentCredentialType,
        newCredential: params.newCredential,
        newCredentialType: params.newCredentialType,
      });
      if (!rotated?.sessionToken) {
        throw new Error('El servidor no devolvió un token rotado.');
      }
      setSession({
        sessionToken: rotated.sessionToken,
        username: rotated.username || session.username,
        mustChangePassword: Boolean(rotated.mustChangePassword),
        expiresAt:
          typeof rotated.expiresAt === 'number'
            ? rotated.expiresAt
            : session.expiresAt,
        passwordChangedAt: rotated.passwordChangedAt ?? session.passwordChangedAt ?? undefined,
        deviceId: rotated.deviceId || session.deviceId,
        pinConfigured:
          typeof rotated.pinConfigured === 'boolean'
            ? rotated.pinConfigured
            : params.newCredentialType === 'pin'
              ? true
              : session.pinConfigured,
        passwordConfigured:
          typeof rotated.passwordConfigured === 'boolean'
            ? rotated.passwordConfigured
            : params.newCredentialType === 'password'
              ? true
              : session.passwordConfigured,
      });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleUpdateDeviceLimit = async (params: {
    maxActiveDevices: DeviceLimitValue;
    revokeDeviceIds?: string[];
  }) => {
    if (!session) return;
    try {
      await deviceAuth.authorizedUpdateDeviceLimit({
        sessionToken: session.sessionToken,
        maxActiveDevices: params.maxActiveDevices,
        revokeDeviceIds: params.revokeDeviceIds,
      });
      await loadAuthorizedDevices(session.sessionToken);
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleRevokeDevice = async (targetDeviceId: string) => {
    if (!session) return;
    try {
      await deviceAuth.authorizedRevokeDevice({
        sessionToken: session.sessionToken,
        targetDeviceId,
      });
      await loadAuthorizedDevices(session.sessionToken);
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleRenameDevice = async (targetDeviceId: string, label: string) => {
    if (!session) return;
    try {
      await deviceAuth.authorizedRenameDevice({
        sessionToken: session.sessionToken,
        targetDeviceId,
        label,
      });
      await loadAuthorizedDevices(session.sessionToken);
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const runDuplicateCheckForItem = useCallback(
    async (
      localId: string,
      hashes: { sourceFileSha256?: string; contentSha256?: string }
    ) => {
      const token = sessionRef.current?.sessionToken;
      if (!token) return;
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === localId
            ? {
                ...q,
                duplicateCheckState: 'checking',
                duplicateCheckError: undefined,
              }
            : q
        )
      );
      try {
        const result = await client.checkDuplicateFingerprint({
          sessionToken: token,
          sourceFileSha256: hashes.sourceFileSha256,
          contentSha256: hashes.contentSha256,
        });
        setQueue((prev) =>
          prev.map((q) => {
            if (q.localId !== localId) return q;
            const nextStatus = result.isDuplicate
              ? 'duplicado'
              : q.validationErrors.length > 0
                ? 'invalido'
                : q.operationStatus === 'borrador_guardado' ||
                    q.operationStatus === 'publicado'
                  ? q.operationStatus
                  : 'listo';
            return {
              ...q,
              duplicateCheckState: 'checked',
              duplicateResult: result,
              selected: result.isDuplicate ? false : q.selected,
              operationStatus: nextStatus,
              operationMessage: result.isDuplicate
                ? result.matches[0]?.title
                  ? `Coincide con "${result.matches[0].title}".`
                  : 'Huella registrada en Convex.'
                : q.operationMessage,
            };
          })
        );
      } catch (err) {
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === localId
              ? {
                  ...q,
                  duplicateCheckState: 'error',
                  duplicateCheckError: extractConvexErrorMessage(err),
                }
              : q
          )
        );
      }
    },
    [client]
  );

  const handleAddTextFiles = useCallback(
    async (files: File[]) => {
      setBannerMessage(null);

      const newItems: QueueItem[] = files.map((file) => ({
        localId: createLocalId(),
        fileName: file.name,
        fileSizeBytes: file.size,
        file,
        metadata: {
          categorySlug: '',
          title: file.name.replace(/\.[^/.]+$/, ''),
          subtitle: '',
          summary: '',
          author: '',
          topic: '',
          documentCode: '',
          documentType: '',
          congressOrPlenum: '',
          legislationStatus: '',
          externalKey: '',
          verificationStatus: 'pending_verification',
          reuseAuthorization: 'pending_check',
          sourceName: '',
          sourceUrl: '',
          sourceReference: '',
          publishedDate: '',
          versionLabel: 'v1.0',
          changeNote: '',
          tagsText: '',
          sortOrderText: '',
          pageCountText: '',
          extractionMethod: 'txt_utf8',
        },
        metadataSource: 'manual',
        manifestMatched: false,
        duplicateCheckState: 'idle',
        selected: false,
        operationStatus: 'analizando',
        validationErrors: [],
        validationWarnings: [],
      }));

      setQueue((prev) => [...prev, ...newItems]);

      for (const item of newItems) {
        const file = item.file!;
        if (file.size > LIMITS.MAX_FILE_SIZE_BYTES) {
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? {
                    ...q,
                    operationStatus: 'invalido',
                    validationErrors: [
                      `El archivo supera el límite máximo de 20 MB por TXT (${(file.size / (1024 * 1024)).toFixed(2)} MB).`,
                    ],
                  }
                : q
            )
          );
          continue;
        }

        try {
          const buffer = await file.arrayBuffer();
          const rawBytes = new Uint8Array(buffer);
          const rawText = decodeUtf8Strict(rawBytes);
          const parseResult = parseDocumentText(rawText, file.name);
          const [sourceFileSha256, contentSha256] = await Promise.all([
            sha256FromBytes(rawBytes),
            sha256FromText(parseResult.normalizedContent),
          ]);

          let metadata = buildInitialMetadata(parseResult);
          let metadataSource: QueueItem['metadataSource'] =
            parseResult.hasComundocHeader
              ? 'comundoc_header'
              : parseResult.suggestedCategorySlug
                ? 'auto_suggested'
                : 'manual';
          let manifestMatched = false;

          const matched = findManifestMatch(file.name, manifestEntries);
          if (matched) {
            metadata = applyManifestToMetadata(metadata, matched);
            metadataSource = 'manifest';
            manifestMatched = true;
          }

          const check = validateMetadataAndParse(
            {
              metadata,
              parseResult,
              fileSizeBytes: file.size,
            },
            allowedCategorySlugs,
            LIMITS
          );

          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? {
                    ...q,
                    rawBytes,
                    parseResult,
                    metadata,
                    metadataSource,
                    manifestMatched,
                    sourceFileSha256,
                    contentSha256,
                    validationErrors: check.errors,
                    validationWarnings: check.warnings,
                    operationStatus:
                      check.errors.length > 0 ? 'invalido' : 'listo',
                  }
                : q
            )
          );

          void runDuplicateCheckForItem(item.localId, {
            sourceFileSha256,
            contentSha256,
          });
        } catch (err) {
          const message =
            err instanceof TypeError
              ? 'El archivo no está codificado en UTF-8 válido.'
              : extractConvexErrorMessage(err);
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? {
                    ...q,
                    operationStatus: 'invalido',
                    validationErrors: [message],
                  }
                : q
            )
          );
        }
      }
    },
    [allowedCategorySlugs, manifestEntries, runDuplicateCheckForItem]
  );

  const handleAttachManifestFile = async (file: File) => {
    setManifestError(undefined);
    try {
      const text = await file.text();
      const parsed = parseManifestJson(text);
      if (parsed.error) {
        setManifestError(parsed.error);
        return;
      }
      setManifestFileName(file.name);
      setManifestEntries(parsed.entries);

      let matchedCount = 0;
      setQueue((prev) =>
        prev.map((q) => {
          const match = findManifestMatch(q.fileName, parsed.entries);
          if (!match) return q;
          matchedCount += 1;
          const metadata = applyManifestToMetadata(q.metadata, match);
          const check = validateMetadataAndParse(
            {
              metadata,
              parseResult: q.parseResult,
              fileSizeBytes: q.fileSizeBytes,
            },
            allowedCategorySlugs,
            LIMITS
          );
          const nextStatus = q.duplicateResult?.isDuplicate
            ? 'duplicado'
            : check.errors.length > 0
              ? 'invalido'
              : q.operationStatus === 'borrador_guardado' ||
                  q.operationStatus === 'publicado'
                ? q.operationStatus
                : 'listo';
          return {
            ...q,
            metadata,
            metadataSource: 'manifest',
            manifestMatched: true,
            validationErrors: check.errors,
            validationWarnings: check.warnings,
            operationStatus: nextStatus,
          };
        })
      );

      setBannerMessage({
        tone: 'ok',
        text: `Manifiesto "${file.name}" cargado (${parsed.entries.length} registros, ${matchedCount} coincidencia(s) en cola).`,
      });
    } catch {
      setManifestError('No se pudo leer el archivo JSON seleccionado.');
    }
  };

  const handleClearManifest = () => {
    setManifestFileName(undefined);
    setManifestEntries([]);
    setManifestError(undefined);
  };

  const handleUpdateMetadata = (
    localId: string,
    patch: Partial<EditableDocumentMetadata>
  ) => {
    setQueue((prev) =>
      prev.map((q) => {
        if (q.localId !== localId) return q;
        const metadata = { ...q.metadata, ...patch };
        const check = validateMetadataAndParse(
          {
            metadata,
            parseResult: q.parseResult,
            fileSizeBytes: q.fileSizeBytes,
          },
          allowedCategorySlugs,
          LIMITS
        );
        const nextStatus = q.duplicateResult?.isDuplicate
          ? 'duplicado'
          : check.errors.length > 0
            ? 'invalido'
            : q.operationStatus === 'borrador_guardado' ||
                q.operationStatus === 'publicado'
              ? q.operationStatus
              : 'listo';
        return {
          ...q,
          metadata,
          metadataSource: 'manual',
          validationErrors: check.errors,
          validationWarnings: check.warnings,
          selected: check.errors.length > 0 ? false : q.selected,
          operationStatus: nextStatus,
        };
      })
    );
  };

  useEffect(() => {
    if (categories.length === 0) return;
    setQueue((prev) =>
      prev.map((q) => {
        if (!q.parseResult) return q;
        const check = validateMetadataAndParse(
          {
            metadata: q.metadata,
            parseResult: q.parseResult,
            fileSizeBytes: q.fileSizeBytes,
          },
          allowedCategorySlugs,
          LIMITS
        );
        const nextStatus = q.duplicateResult?.isDuplicate
          ? 'duplicado'
          : check.errors.length > 0
            ? 'invalido'
            : q.operationStatus === 'borrador_guardado' ||
                q.operationStatus === 'publicado' ||
                q.operationStatus === 'subiendo' ||
                q.operationStatus === 'importando' ||
                q.operationStatus === 'publicando' ||
                q.operationStatus === 'error'
              ? q.operationStatus
              : 'listo';
        return {
          ...q,
          validationErrors: check.errors,
          validationWarnings: check.warnings,
          selected: check.errors.length > 0 ? false : q.selected,
          operationStatus: nextStatus,
        };
      })
    );
  }, [categories, allowedCategorySlugs]);

  const handleToggleItemSelection = (localId: string) => {
    setQueue((prev) =>
      prev.map((q) =>
        q.localId === localId && isItemEligibleForSelection(q)
          ? { ...q, selected: !q.selected }
          : q
      )
    );
  };

  const handleToggleSelectAllValid = () => {
    setQueue((prev) => {
      const eligible = prev.filter(isItemEligibleForSelection);
      const shouldSelectAll = !eligible.every((item) => item.selected);
      return prev.map((q) =>
        isItemEligibleForSelection(q) ? { ...q, selected: shouldSelectAll } : q
      );
    });
  };

  const handleRemoveItem = (localId: string) => {
    setQueue((prev) => prev.filter((q) => q.localId !== localId));
  };

  const handleRecheckDuplicate = (localId: string) => {
    const target = queue.find((q) => q.localId === localId);
    if (!target) return;
    void runDuplicateCheckForItem(localId, {
      sourceFileSha256: target.sourceFileSha256,
      contentSha256: target.contentSha256,
    });
  };

  const runBatchOperation = async (
    itemIds: string[],
    mode: 'draft' | 'publish'
  ) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;

    setBatchBusy(true);
    setBannerMessage(null);
    let okCount = 0;
    let errorCount = 0;

    for (const id of itemIds) {
      const item = queue.find((q) => q.localId === id);
      if (!item || !isItemEligibleForSelection(item)) continue;

      const onProgress = (update: {
        operationStatus: QueueItem['operationStatus'];
        progressLabel: string;
        progressPercent: number;
        operationMessage?: string;
        savedDocumentId?: string;
        savedVersionId?: string;
        savedSectionCount?: number;
        verifiedAfterWrite?: boolean;
      }) => {
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === id
              ? {
                  ...q,
                  operationStatus: update.operationStatus,
                  progressLabel: update.progressLabel,
                  progressPercent: update.progressPercent,
                  operationMessage: update.operationMessage ?? q.operationMessage,
                  savedDocumentId: update.savedDocumentId ?? q.savedDocumentId,
                  savedVersionId: update.savedVersionId ?? q.savedVersionId,
                  savedSectionCount:
                    update.savedSectionCount ?? q.savedSectionCount,
                  verifiedAfterWrite:
                    update.verifiedAfterWrite ?? q.verifiedAfterWrite,
                  selected:
                    update.operationStatus === 'publicado' ? false : q.selected,
                }
              : q
          )
        );
      };

      try {
        if (mode === 'draft') {
          await processSaveDraftForItem({
            client,
            deviceAuth,
            sessionToken: token,
            item,
            onProgress,
          });
        } else {
          await processPublishForItem({
            client,
            deviceAuth,
            sessionToken: token,
            item,
            onProgress,
          });
        }
        okCount += 1;
      } catch (err) {
        errorCount += 1;
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === id
              ? {
                  ...q,
                  operationStatus: 'error',
                  progressLabel: 'Error',
                  progressPercent: 0,
                  operationMessage: extractConvexErrorMessage(err),
                }
              : q
          )
        );
      }
    }

    setBatchBusy(false);
    await loadDocuments(token);

    setBannerMessage({
      tone: errorCount > 0 ? 'error' : 'ok',
      text:
        mode === 'draft'
          ? `Borradores procesados: ${okCount} correcto(s), ${errorCount} con error.`
          : `Publicación procesada: ${okCount} publicado(s), ${errorCount} con error.`,
    });
  };

  const handleRetryItem = async (localId: string) => {
    const item = queue.find((q) => q.localId === localId);
    if (!item || !session) return;
    setQueue((prev) =>
      prev.map((q) =>
        q.localId === localId
          ? { ...q, operationStatus: 'listo', operationMessage: undefined }
          : q
      )
    );
    await runBatchOperation([localId], item.savedVersionId ? 'publish' : 'draft');
  };

  const loadDocumentDetail = useCallback(
    async (documentId: string, preferredVersionId?: string) => {
      const token = sessionRef.current?.sessionToken;
      if (!token) return;
      setSelectedDocId(documentId);
      setDetailError(undefined);
      setVersionsLoading(true);
      setSectionsLoading(false);
      setVersionSections([]);
      setSelectedVersionId(null);

      try {
        const vers = await client.listVersionsByDocument({
          sessionToken: token,
          documentId,
        });
        setDocVersions(vers);
        const firstId =
          preferredVersionId ||
          (vers.length > 0 ? getVersionId(vers[0]) : undefined);
        if (firstId) {
          setSelectedVersionId(firstId);
          setSectionsLoading(true);
          const secs = await client.listSectionsByVersion({
            sessionToken: token,
            documentId,
            versionId: firstId,
          });
          setVersionSections(secs);
        }
      } catch (err) {
        setDetailError(extractConvexErrorMessage(err));
      } finally {
        setVersionsLoading(false);
        setSectionsLoading(false);
      }
    },
    [client]
  );

  const handleSelectVersion = async (documentId: string, versionId: string) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    setSelectedVersionId(versionId);
    setSectionsLoading(true);
    setDetailError(undefined);
    try {
      const secs = await client.listSectionsByVersion({
        sessionToken: token,
        documentId,
        versionId,
      });
      setVersionSections(secs);
    } catch (err) {
      setDetailError(extractConvexErrorMessage(err));
    } finally {
      setSectionsLoading(false);
    }
  };

  const handleOpenExistingDocument = (documentId: string) => {
    setActiveTab('catalog');
    if (session) {
      void loadDocuments(session.sessionToken, { status: '', category: '' });
      setStatusFilter('');
      setCategoryFilter('');
      void loadDocumentDetail(documentId);
    }
  };

  const handleConfirmModal = async () => {
    if (!pendingConfirm || !session) return;
    setConfirmBusy(true);
    const action = pendingConfirm;

    try {
      if (action.type === 'save_drafts') {
        setPendingConfirm(null);
        setConfirmBusy(false);
        await runBatchOperation(action.itemIds, 'draft');
        return;
      }

      if (action.type === 'publish_queue') {
        setPendingConfirm(null);
        setConfirmBusy(false);
        await runBatchOperation(action.itemIds, 'publish');
        return;
      }

      if (action.type === 'publish_existing_draft') {
        const docId = getDocumentId(action.document);
        const verId = getVersionId(action.version);
        await deviceAuth.authorizedPublishVersion({
          sessionToken: session.sessionToken,
          documentId: docId,
          versionId: verId,
        });
        await Promise.all([
          loadDocuments(session.sessionToken),
          loadDocumentDetail(docId, verId),
        ]);
        setBannerMessage({
          tone: 'ok',
          text: `Versión "${action.version.versionLabel || verId}" de "${action.document.title}" publicada y verificada.`,
        });
      }
    } catch (err) {
      setBannerMessage({
        tone: 'error',
        text: extractConvexErrorMessage(err),
      });
    } finally {
      setConfirmBusy(false);
      setPendingConfirm(null);
    }
  };

  // 1. Portada discreta por defecto (cero formulario/textos extra)
  if (!session && !accessRevealed) {
    return <CoverScreen onRevealAccess={handleRevealAccess} />;
  }

  // 2. Verificación fail-closed y acceso con DeviceAuth
  if (!session) {
    return (
      <LoginView
        isOnline={isOnline}
        securityGateState={securityGateState}
        securityGate={securityGate}
        onRetrySecurityGate={() => void verifySecurityGate()}
        onBackToCover={() => setAccessRevealed(false)}
        onSignInDevice={handleSignInDevice}
        onRecoverDevice={handleRecoverDevice}
        noticeMessage={authNotice}
      />
    );
  }

  // 3. Cambio obligatorio de contraseña inicial (firmado con operationGrant)
  if (session.mustChangePassword) {
    return (
      <SecurityView
        session={session}
        allowedOrigin={securityGate?.allowedOrigin}
        enforcementMode={securityGate?.enforcementMode}
        mandatoryPasswordChange
        onUpdateCredential={handleUpdateCredential}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  const selectedValidQueueItems = queue.filter(
    (q) => isItemEligibleForSelection(q) && q.selected
  );

  const confirmModalCopy = (() => {
    if (!pendingConfirm) return null;
    if (pendingConfirm.type === 'save_drafts') {
      const items = pendingConfirm.itemIds
        .map((id) => queue.find((q) => q.localId === id))
        .filter((q): q is QueueItem => Boolean(q))
        .map(
          (q) =>
            `${q.metadata.title} (${q.parseResult?.sections.length ?? 0} secciones · ${q.metadata.versionLabel})`
        );
      return {
        title: 'Confirmar guardado de borrador',
        description:
          'Cada solicitud de subida e importación se firmará criptográficamente con este navegador y se guardará como borrador en Convex.',
        items,
        confirmLabel: `Guardar ${items.length} borrador(es)`,
        tone: 'primary' as const,
      };
    }
    if (pendingConfirm.type === 'publish_queue') {
      const items = pendingConfirm.itemIds
        .map((id) => queue.find((q) => q.localId === id))
        .filter((q): q is QueueItem => Boolean(q))
        .map(
          (q) =>
            `${q.metadata.title} (${q.parseResult?.sections.length ?? 0} secciones · ${q.metadata.versionLabel})`
        );
      return {
        title: 'Confirmar publicación en producción',
        description:
          'Se guardará cada documento como borrador y se firmará publishVersion exactamente sobre esa versión para activarla en la sincronización móvil.',
        items,
        warningNote:
          'Los documentos publicados pasarán a estar disponibles en el catálogo que sincroniza ComunDoc Android para lectura offline.',
        confirmLabel: `Publicar ${items.length} documento(s)`,
        tone: 'danger' as const,
      };
    }
    return {
      title: 'Confirmar publicación de borrador',
      description: `Se firmará y publicará la versión "${pendingConfirm.version.versionLabel || getVersionId(pendingConfirm.version)}" del documento "${pendingConfirm.document.title}".`,
      items: [
        `${pendingConfirm.document.title} — ${pendingConfirm.version.versionLabel || getVersionId(pendingConfirm.version)}`,
      ],
      warningNote:
        'Esta acción activa la versión en producción para la sincronización offline de ComunDoc Android.',
      confirmLabel: 'Publicar borrador',
      tone: 'danger' as const,
    };
  })();

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F4]">
      <AppHeader
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab === 'catalog' && session) {
            void loadDocuments(session.sessionToken);
          } else if (tab === 'security' && session) {
            void loadAuthorizedDevices(session.sessionToken);
          }
        }}
        onSignOut={() => void handleSignOut()}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {bannerMessage && (
          <div
            role={bannerMessage.tone === 'error' ? 'alert' : 'status'}
            className={`flex items-center justify-between gap-4 border px-4 py-3 text-sm ${
              bannerMessage.tone === 'error'
                ? 'border-[#C9363F]/30 bg-[#FCEEEF] text-[#8E1F27]'
                : 'border-[#176A45]/25 bg-[#ECF6F0] text-[#176A45]'
            }`}
          >
            <span>{bannerMessage.text}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="shrink-0 text-xs font-medium underline"
            >
              Ocultar
            </button>
          </div>
        )}

        {activeTab === 'upload' && (
          <UploadWorkspace
            username={session.username}
            sessionExpiresAt={session.expiresAt}
            categories={categories}
            categoriesLoaded={categoriesLoaded}
            categoriesError={categoriesError}
            missingCategoryLabels={missingCategoryLabels}
            onRetryCategories={() => void loadCategories(session.sessionToken)}
            onOpenInitializeCategories={handleOpenInitializeCategories}
            onOpenChangePassword={() => setActiveTab('security')}
            queue={queue}
            manifestFileName={manifestFileName}
            manifestEntries={manifestEntries}
            manifestError={manifestError}
            batchBusy={batchBusy}
            onAddTextFiles={(files) => void handleAddTextFiles(files)}
            onAttachManifestFile={(file) => void handleAttachManifestFile(file)}
            onClearManifest={handleClearManifest}
            onToggleItemSelection={handleToggleItemSelection}
            onToggleSelectAllValid={handleToggleSelectAllValid}
            onRemoveItem={handleRemoveItem}
            onUpdateMetadata={handleUpdateMetadata}
            onRecheckDuplicate={handleRecheckDuplicate}
            onRequestSaveDrafts={() =>
              setPendingConfirm({
                type: 'save_drafts',
                itemIds: selectedValidQueueItems.map((q) => q.localId),
              })
            }
            onRequestPublishSelected={() =>
              setPendingConfirm({
                type: 'publish_queue',
                itemIds: selectedValidQueueItems.map((q) => q.localId),
              })
            }
            onRetryItem={(id) => void handleRetryItem(id)}
            onOpenExistingDocument={handleOpenExistingDocument}
          />
        )}

        {activeTab === 'catalog' && (
          <CatalogView
            categories={categories}
            categoriesLoaded={categoriesLoaded}
            categoriesError={categoriesError}
            missingCategoryLabels={missingCategoryLabels}
            onOpenInitializeCategories={handleOpenInitializeCategories}
            documents={documents}
            loading={docsLoading}
            error={docsError}
            statusFilter={statusFilter}
            categoryFilter={categoryFilter}
            selectedDocumentId={selectedDocId}
            versions={docVersions}
            versionsLoading={versionsLoading}
            selectedVersionId={selectedVersionId}
            sections={versionSections}
            sectionsLoading={sectionsLoading}
            detailError={detailError}
            onStatusFilterChange={(next) => {
              setStatusFilter(next);
              void loadDocuments(session.sessionToken, { status: next });
            }}
            onCategoryFilterChange={(next) => {
              setCategoryFilter(next);
              void loadDocuments(session.sessionToken, { category: next });
            }}
            onRefresh={() => void loadDocuments(session.sessionToken)}
            onSelectDocument={(id) => {
              if (!id) {
                setSelectedDocId(null);
                setDocVersions([]);
                setSelectedVersionId(null);
                setVersionSections([]);
                return;
              }
              void loadDocumentDetail(id);
            }}
            onSelectVersion={(docId, verId) =>
              void handleSelectVersion(docId, verId)
            }
            onRequestPublishDraft={(doc, version) =>
              setPendingConfirm({
                type: 'publish_existing_draft',
                document: doc,
                version,
              })
            }
          />
        )}

        {activeTab === 'security' && (
          <SecurityView
            session={session}
            allowedOrigin={securityGate?.allowedOrigin}
            enforcementMode={securityGate?.enforcementMode}
            pwaInstall={pwaInstall}
            devicesData={authorizedDevices}
            devicesLoading={devicesLoading}
            devicesError={devicesError}
            onRefreshDevices={() => void loadAuthorizedDevices(session.sessionToken)}
            onUpdateDeviceLimit={handleUpdateDeviceLimit}
            onRevokeDevice={handleRevokeDevice}
            onRenameDevice={handleRenameDevice}
            onUpdateCredential={handleUpdateCredential}
            onSignOut={() => void handleSignOut()}
          />
        )}
      </main>

      <footer className="border-t border-[#E0DBD0] bg-white px-4 py-3 text-xs text-[#6D7787] sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
          <span>ComunDoc Admin</span>
          <span className="font-mono">{CONVEX_DEPLOYMENT_URL}</span>
        </div>
      </footer>

      {confirmModalCopy && (
        <ConfirmModal
          open={Boolean(pendingConfirm)}
          title={confirmModalCopy.title}
          description={confirmModalCopy.description}
          items={confirmModalCopy.items}
          warningNote={confirmModalCopy.warningNote}
          confirmLabel={confirmModalCopy.confirmLabel}
          tone={confirmModalCopy.tone}
          busy={confirmBusy}
          onConfirm={() => void handleConfirmModal()}
          onCancel={() => {
            if (!confirmBusy) setPendingConfirm(null);
          }}
        />
      )}

      <MissingCategoriesModal
        open={catModalOpen}
        existingCategories={categories}
        missingCategories={missingCategories}
        busy={catInitBusy}
        completed={catInitCompleted}
        progressBySlug={catInitProgress}
        onConfirm={() => void handleConfirmInitializeCategories()}
        onClose={() => {
          if (!catInitBusy) setCatModalOpen(false);
        }}
      />
    </div>
  );
}
