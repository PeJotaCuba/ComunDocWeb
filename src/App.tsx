import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CONVEX_DEPLOYMENT_URL,
  LIMITS,
  type AdminHomeHighlightItem,
  type AdminSession,
  type AuthorPortraitSummary,
  type AuthorSpeakerId,
  type AuthorizedDevicesListResult,
  type AvailableHomeHighlightCandidates,
  type CatalogDocument,
  type CategoryItem,
  type ConcreteCredentialType,
  type CreateEphemerisArgs,
  type CredentialType,
  type DeviceLimitValue,
  type DocumentSectionInput,
  type DocumentStatus,
  type DocumentVersion,
  type EditableDocumentMetadata,
  type EphemerisRecord,
  type EphemerisSummary,
  type HomeHighlightTargetType,
  type ImportEphemeridesBatchArgs,
  type KnownCategorySlug,
  type ManifestEntry,
  type QueueItem,
  type StoredSection,
  type UpdateEphemerisArgs,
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
  recalculateParsedSections,
} from './lib/documentParser.ts';
import type { StructuralProfile } from './lib/editorialClassifier.ts';
import {
  applyManifestToMetadata,
  findManifestMatch,
  parseManifestJson,
} from './lib/manifest.ts';
import { sha256FromBytes, sha256FromText } from './lib/sha256.ts';
import {
  buildUpdateDocumentPayload,
  getDocumentId,
  getVersionId,
  isItemEligibleForPublish,
  isItemEligibleForSelection,
  validateMetadataAndParse,
} from './lib/validation.ts';
import {
  processPublishForItem,
  processSaveDraftForItem,
} from './lib/publishWorkflow.ts';
import { preparePortraitUploadAssets } from './lib/imageThumbnails.ts';
import {
  AdminShell,
  type AppSection,
  type LibraryDestinationNavItem,
} from './components/AdminShell.tsx';
import { AdminHomeView } from './components/AdminHomeView.tsx';
import { CoverScreen } from './components/CoverScreen.tsx';
import { LoginView } from './components/LoginView.tsx';
import { SecurityView } from './components/SecurityView.tsx';
import {
  UploadWorkspace,
  type ImportWizardStep,
} from './components/UploadWorkspace.tsx';
import { CatalogView } from './components/CatalogView.tsx';
import { HomeHighlightsView } from './components/HomeHighlightsView.tsx';
import { EphemeridesView } from './components/EphemeridesView.tsx';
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
  | {
      type: 'change_document_status';
      document: CatalogDocument;
      nextStatus: DocumentStatus;
      isInHighlights: boolean;
    }
  | null;

const SIDEBAR_DESTINATIONS: readonly {
  slug: KnownCategorySlug;
  label: string;
  shortLabel: string;
}[] = [
  { slug: 'partido', label: 'Partido', shortLabel: 'Partido' },
  {
    slug: 'congresos_y_plenos',
    label: 'Congresos y Plenos',
    shortLabel: 'Congresos y Plenos',
  },
  { slug: 'discursos', label: 'Discursos', shortLabel: 'Discursos' },
  { slug: 'legislacion', label: 'Legislación', shortLabel: 'Legislación' },
  {
    slug: 'transformaciones_economicas_sociales',
    label: 'Transformaciones Económicas y Sociales',
    shortLabel: 'Transformaciones (23 ejes)',
  },
  {
    slug: 'materiales_de_estudio',
    label: 'Materiales de Estudio',
    shortLabel: 'Materiales de Estudio',
  },
];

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

  // Navegación principal (Inicio del panel inmediatamente tras iniciar sesión)
  const [activeSection, setActiveSection] = useState<AppSection>('dashboard');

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

  // Retratos por orador (Discursos)
  const [authorPortraits, setAuthorPortraits] = useState<AuthorPortraitSummary[]>([]);
  const [portraitsLoading, setPortraitsLoading] = useState(false);
  const [portraitsError, setPortraitsError] = useState<string | undefined>();

  // Novedades de Inicio
  const [homeHighlights, setHomeHighlights] = useState<AdminHomeHighlightItem[]>([]);
  const [homeCandidates, setHomeCandidates] =
    useState<AvailableHomeHighlightCandidates>({ documents: [], news: [] });
  const [highlightsLoading, setHighlightsLoading] = useState(false);
  const [highlightsError, setHighlightsError] = useState<string | undefined>();

  // Efemérides cubanas
  const [ephemeridesRecords, setEphemeridesRecords] = useState<EphemerisRecord[]>([]);
  const [ephemeridesSummary, setEphemeridesSummary] = useState<EphemerisSummary | null>(null);
  const [ephemeridesLoading, setEphemeridesLoading] = useState(false);
  const [ephemeridesError, setEphemeridesError] = useState<string | undefined>();

  // Cola de carga local y estado persistente del flujo guiado
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [uploadActiveItemId, setUploadActiveItemId] = useState<string | null>(
    null
  );
  const [uploadActiveStep, setUploadActiveStep] =
    useState<ImportWizardStep>('upload');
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
    setAuthorPortraits([]);
    setPortraitsLoading(false);
    setPortraitsError(undefined);
    setHomeHighlights([]);
    setHomeCandidates({ documents: [], news: [] });
    setHighlightsLoading(false);
    setHighlightsError(undefined);
    setEphemeridesRecords([]);
    setEphemeridesSummary(null);
    setEphemeridesLoading(false);
    setEphemeridesError(undefined);
    setQueue([]);
    setUploadActiveItemId(null);
    setUploadActiveStep('upload');
    setManifestFileName(undefined);
    setManifestEntries([]);
    setManifestError(undefined);
    setPendingConfirm(null);
    setBannerMessage(null);
    setStatusFilter('');
    setCategoryFilter('');
    setActiveSection('dashboard');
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

  // Carga el catálogo completo para mantener contadores reales en Inicio del panel y Barra lateral;
  // el filtrado por destino y estado se aplica de forma instantánea en Biblioteca.
  const loadDocuments = useCallback(
    async (sessionToken: string) => {
      setDocsLoading(true);
      setDocsError(undefined);
      try {
        const list = await client.listDocuments({
          sessionToken,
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
    [client]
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

  const loadAuthorPortraits = useCallback(
    async (sessionToken: string) => {
      setPortraitsLoading(true);
      setPortraitsError(undefined);
      try {
        const list = await client.listAuthorPortraits({ sessionToken });
        setAuthorPortraits(list);
      } catch (err) {
        setPortraitsError(
          `No se pudieron cargar los retratos de oradores: ${extractConvexErrorMessage(err)}`
        );
      } finally {
        setPortraitsLoading(false);
      }
    },
    [client]
  );

  const loadHomeHighlightsData = useCallback(
    async (sessionToken: string) => {
      setHighlightsLoading(true);
      setHighlightsError(undefined);
      try {
        const [items, candidates] = await Promise.all([
          client.listHomeHighlights({ sessionToken }),
          client.listAvailableHomeHighlightCandidates({ sessionToken }),
        ]);
        setHomeHighlights(items);
        setHomeCandidates(candidates);
      } catch (err) {
        setHighlightsError(
          `No se pudieron cargar las Novedades de Inicio: ${extractConvexErrorMessage(err)}`
        );
      } finally {
        setHighlightsLoading(false);
      }
    },
    [client]
  );

  const loadEphemeridesData = useCallback(
    async (sessionToken: string) => {
      setEphemeridesLoading(true);
      setEphemeridesError(undefined);
      try {
        const [summary, listRes] = await Promise.all([
          client.getEphemeridesSummary({ sessionToken }),
          client.listEphemerides({ sessionToken, limit: 1500 }),
        ]);
        setEphemeridesSummary(summary);
        setEphemeridesRecords(listRes.items);
      } catch (err) {
        setEphemeridesError(
          `No se pudieron cargar las efemérides: ${extractConvexErrorMessage(err)}`
        );
      } finally {
        setEphemeridesLoading(false);
      }
    },
    [client]
  );

  useEffect(() => {
    if (!session || session.mustChangePassword) return;
    void loadCategories(session.sessionToken);
    void loadDocuments(session.sessionToken);
    void loadAuthorizedDevices(session.sessionToken);
    void loadAuthorPortraits(session.sessionToken);
    void loadHomeHighlightsData(session.sessionToken);
  }, [
    session,
    loadCategories,
    loadDocuments,
    loadAuthorizedDevices,
    loadAuthorPortraits,
    loadHomeHighlightsData,
  ]);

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
      if (newItems.length > 0) {
        setUploadActiveItemId((cur) => cur ?? newItems[0].localId);
      }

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
          structuralReviewConfirmed:
            patch.categorySlug !== undefined ||
            patch.documentType !== undefined ||
            patch.tagsText !== undefined
              ? false
              : q.structuralReviewConfirmed,
          validationErrors: check.errors,
          validationWarnings: check.warnings,
          selected: check.errors.length > 0 ? false : q.selected,
          operationStatus: nextStatus,
        };
      })
    );
  };

  const handleUpdateQueueSections = useCallback(
    (localId: string, nextSections: DocumentSectionInput[]) => {
      const target = queue.find((q) => q.localId === localId);
      if (!target || !target.parseResult) return;

      const recalc = recalculateParsedSections(
        nextSections,
        target.parseResult.structuralProfile ?? 'generic'
      );
      const updatedParse = {
        ...target.parseResult,
        sections: recalc.sections,
        issues: recalc.issues,
        normalizedContent: recalc.normalizedContent,
        totalBytes: recalc.totalBytes,
      };
      const check = validateMetadataAndParse(
        {
          metadata: target.metadata,
          parseResult: updatedParse,
          fileSizeBytes: target.fileSizeBytes,
        },
        allowedCategorySlugs,
        LIMITS
      );

      setQueue((prev) =>
        prev.map((q) => {
          if (q.localId !== localId) return q;
          const nextStatus =
            check.errors.length > 0
              ? 'invalido'
              : q.operationStatus === 'borrador_guardado' ||
                  q.operationStatus === 'publicado'
                ? q.operationStatus
                : 'listo';
          return {
            ...q,
            parseResult: updatedParse,
            structuralReviewConfirmed: false,
            validationErrors: check.errors,
            validationWarnings: check.warnings,
            selected: check.errors.length > 0 ? false : q.selected,
            operationStatus: nextStatus,
          };
        })
      );

      void (async () => {
        try {
          const contentSha256 = await sha256FromText(
            updatedParse.normalizedContent
          );
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === localId ? { ...q, contentSha256 } : q
            )
          );
          void runDuplicateCheckForItem(localId, {
            sourceFileSha256: target.sourceFileSha256,
            contentSha256,
          });
        } catch {
          // Si falla el hash local, el recálculo de secciones ya quedó reflejado.
        }
      })();
    },
    [queue, allowedCategorySlugs, runDuplicateCheckForItem]
  );

  const handleReparseWithProfile = useCallback(
    (localId: string, profile: StructuralProfile) => {
      const target = queue.find((q) => q.localId === localId);
      if (!target || !target.rawBytes) return;

      try {
        const rawText = decodeUtf8Strict(target.rawBytes);
        const nextParse = parseDocumentText(rawText, target.fileName, {
          forcedProfile: profile,
        });
        const check = validateMetadataAndParse(
          {
            metadata: target.metadata,
            parseResult: nextParse,
            fileSizeBytes: target.fileSizeBytes,
          },
          allowedCategorySlugs,
          LIMITS
        );

        setQueue((prev) =>
          prev.map((q) => {
            if (q.localId !== localId) return q;
            const nextStatus =
              check.errors.length > 0
                ? 'invalido'
                : q.operationStatus === 'borrador_guardado' ||
                    q.operationStatus === 'publicado'
                  ? q.operationStatus
                  : 'listo';
            return {
              ...q,
              parseResult: nextParse,
              structuralReviewConfirmed: false,
              validationErrors: check.errors,
              validationWarnings: check.warnings,
              selected: check.errors.length > 0 ? false : q.selected,
              operationStatus: nextStatus,
            };
          })
        );

        void (async () => {
          const contentSha256 = await sha256FromText(nextParse.normalizedContent);
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === localId ? { ...q, contentSha256 } : q
            )
          );
          void runDuplicateCheckForItem(localId, {
            sourceFileSha256: target.sourceFileSha256,
            contentSha256,
          });
        })();
      } catch (err) {
        setBannerMessage({
          tone: 'error',
          text: `No se pudo reconstruir el documento: ${extractConvexErrorMessage(err)}`,
        });
      }
    },
    [queue, allowedCategorySlugs, runDuplicateCheckForItem]
  );

  const handleToggleStructuralReview = useCallback(
    (localId: string, confirmed: boolean) => {
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === localId
            ? { ...q, structuralReviewConfirmed: confirmed }
            : q
        )
      );
    },
    []
  );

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
    setQueue((prev) => {
      const next = prev.filter((q) => q.localId !== localId);
      if (uploadActiveItemId === localId) {
        setUploadActiveItemId(next[0]?.localId ?? null);
      }
      if (next.length === 0) {
        setUploadActiveStep('upload');
      }
      return next;
    });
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
      if (
        !item ||
        (mode === 'publish'
          ? !isItemEligibleForPublish(item)
          : !isItemEligibleForSelection(item))
      ) {
        continue;
      }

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

  const handleOpenExistingDocument = (
    documentId: string,
    targetCategorySlug?: string
  ) => {
    setActiveSection('catalog');
    setStatusFilter('');
    setCategoryFilter(targetCategorySlug ?? '');
    if (session) {
      void loadDocuments(session.sessionToken);
      void loadDocumentDetail(documentId);
    }
  };

  const handleUpdateDocumentMetadata = async (params: {
    documentId: string;
    metadata: EditableDocumentMetadata;
    status: DocumentStatus;
  }) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      const payload = buildUpdateDocumentPayload({
        sessionToken: token,
        documentId: params.documentId,
        metadata: params.metadata,
        status: params.status,
      });
      await deviceAuth.authorizedUpdateDocument(payload);
      await Promise.all([
        loadDocuments(token),
        loadDocumentDetail(params.documentId, selectedVersionId || undefined),
        ...(homeHighlights.length > 0 ? [loadHomeHighlightsData(token)] : []),
      ]);
      setBannerMessage({
        tone: 'ok',
        text: `Metadatos de "${params.metadata.title.trim()}" actualizados sin duplicar el documento.`,
      });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleSetDocumentStatus = async (
    documentId: string,
    status: DocumentStatus
  ) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedSetDocumentStatus({
        sessionToken: token,
        documentId,
        status,
      });
      await Promise.all([
        loadDocuments(token),
        loadDocumentDetail(documentId, selectedVersionId || undefined),
        ...(homeHighlights.length > 0 ? [loadHomeHighlightsData(token)] : []),
      ]);
      setBannerMessage({
        tone: 'ok',
        text: `Estado del documento actualizado a "${status}".`,
      });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleSaveNewVersionDraft = async (params: {
    documentId: string;
    versionLabel: string;
    effectiveDate: string;
    changeNote?: string;
    sourceReference?: string;
    sections: DocumentSectionInput[];
    onProgress?: (label: string) => void;
  }) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      params.onProgress?.('Creando nueva versión borrador...');
      const created = await deviceAuth.authorizedAddDocumentVersion({
        sessionToken: token,
        documentId: params.documentId,
        versionLabel: params.versionLabel.trim(),
        effectiveDate: params.effectiveDate.trim(),
        changeNote: params.changeNote?.trim() || undefined,
        sourceReference: params.sourceReference?.trim() || undefined,
        status: 'borrador',
        setAsCurrent: false,
      });

      const total = params.sections.length;
      for (let i = 0; i < total; i += 1) {
        const sec = params.sections[i];
        params.onProgress?.(`Guardando sección ${i + 1} de ${total}...`);
        await deviceAuth.authorizedUpsertSection({
          sessionToken: token,
          documentId: params.documentId,
          versionId: created.versionId,
          orderIndex: i,
          heading: sec.heading,
          body: sec.body,
          pageReference: sec.pageReference?.trim() || undefined,
          hierarchyLevel: sec.hierarchyLevel,
        });
      }

      await Promise.all([
        loadDocuments(token),
        loadDocumentDetail(params.documentId, created.versionId),
      ]);
      setBannerMessage({
        tone: 'ok',
        text: `Nueva versión "${params.versionLabel.trim()}" guardada como borrador (${total} secciones). La versión publicada vigente no fue alterada.`,
      });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleUploadAuthorPortrait = async (params: {
    speakerId: AuthorSpeakerId;
    file: File;
    imageAlt?: string;
    imageCredit?: string;
  }) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      const prepared = await preparePortraitUploadAssets(params.file);
      const originalUploadUrl =
        await deviceAuth.authorizedGenerateAuthorPortraitUploadUrl({
          sessionToken: token,
          mimeType: prepared.originalMimeType,
          sizeBytes: prepared.originalBytes.byteLength,
          variant: 'portrait',
        });
      const imageStorageId = await client.uploadBinaryFile(
        originalUploadUrl,
        prepared.originalBytes,
        prepared.originalMimeType
      );
      const thumbnailUploadUrl =
        await deviceAuth.authorizedGenerateAuthorPortraitUploadUrl({
          sessionToken: token,
          mimeType: prepared.thumbnail.mimeType,
          sizeBytes: prepared.thumbnail.bytes.byteLength,
          variant: 'thumbnail',
        });
      const thumbnailStorageId = await client.uploadBinaryFile(
        thumbnailUploadUrl,
        prepared.thumbnail.bytes,
        prepared.thumbnail.mimeType
      );
      await deviceAuth.authorizedUpsertAuthorPortrait({
        sessionToken: token,
        speakerId: params.speakerId,
        imageStorageId,
        thumbnailStorageId,
        imageAlt: params.imageAlt?.trim() || undefined,
        imageCredit: params.imageCredit?.trim() || undefined,
        mimeType: prepared.originalMimeType,
        sizeBytes: prepared.originalBytes.byteLength,
      });
      await loadAuthorPortraits(token);
      setBannerMessage({
        tone: 'ok',
        text: `Retrato y miniatura WebP (${prepared.thumbnail.width}×${prepared.thumbnail.height} px) actualizados correctamente.`,
      });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleRemoveAuthorPortrait = async (speakerId: AuthorSpeakerId) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedRemoveAuthorPortrait({
        sessionToken: token,
        speakerId,
      });
      await loadAuthorPortraits(token);
      setBannerMessage({
        tone: 'ok',
        text: 'Retrato del orador eliminado correctamente.',
      });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleAddHomeHighlight = async (params: {
    targetType: HomeHighlightTargetType;
    targetId: string;
    setAsFeatured?: boolean;
  }) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedAddHomeHighlight({
        sessionToken: token,
        targetType: params.targetType,
        documentId:
          params.targetType === 'document' ? params.targetId : undefined,
        newsId: params.targetType === 'news' ? params.targetId : undefined,
        setAsFeatured: params.setAsFeatured,
      });
      await loadHomeHighlightsData(token);
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleReorderHomeHighlights = async (orderedIds: string[]) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedReorderHomeHighlights({
        sessionToken: token,
        orderedIds,
      });
      await loadHomeHighlightsData(token);
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleToggleFeaturedHighlight = async (
    highlightId: string,
    isFeatured: boolean
  ) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedSetFeaturedHomeHighlight({
        sessionToken: token,
        highlightId,
        isFeatured,
      });
      await loadHomeHighlightsData(token);
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleRemoveHomeHighlight = async (highlightId: string) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedRemoveHomeHighlight({
        sessionToken: token,
        highlightId,
      });
      await loadHomeHighlightsData(token);
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleCreateEphemeris = async (
    args: Omit<CreateEphemerisArgs, 'sessionToken'>
  ) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedCreateEphemeris({
        ...args,
        sessionToken: token,
      });
      await loadEphemeridesData(token);
      setBannerMessage({ tone: 'ok', text: 'Efeméride guardada correctamente.' });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleUpdateEphemeris = async (
    args: Omit<UpdateEphemerisArgs, 'sessionToken'>
  ) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedUpdateEphemeris({
        ...args,
        sessionToken: token,
      });
      await loadEphemeridesData(token);
      setBannerMessage({ tone: 'ok', text: 'Efeméride actualizada correctamente.' });
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
    }
  };

  const handleDeleteEphemeris = async (ephemerisId: string) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) return;
    try {
      await deviceAuth.authorizedDeleteEphemeris({
        sessionToken: token,
        ephemerisId,
      });
      await loadEphemeridesData(token);
      setBannerMessage({ tone: 'ok', text: 'Efeméride eliminada.' });
    } catch (err) {
      const msg = extractConvexErrorMessage(err);
      setBannerMessage({ tone: 'error', text: msg });
      throw new Error(msg);
    }
  };

  const handlePreviewEphemerisScopeCount = useCallback(
    async (params: {
      scope: 'month' | 'year';
      targetMonth?: number;
      targetYear?: number;
    }) => {
      const token = sessionRef.current?.sessionToken;
      if (!token) return 0;
      const res = await client.previewEphemerisScopeCount({
        sessionToken: token,
        scope: params.scope,
        targetMonth: params.targetMonth,
        targetYear: params.targetYear,
      });
      return res.existingCount;
    },
    [client]
  );

  const handleImportEphemeridesBatch = async (
    args: Omit<ImportEphemeridesBatchArgs, 'sessionToken'>
  ) => {
    const token = sessionRef.current?.sessionToken;
    if (!token) {
      throw new Error('Sesión administrativa no disponible.');
    }
    try {
      const res = await deviceAuth.authorizedImportEphemeridesBatch({
        ...args,
        sessionToken: token,
      });
      await loadEphemeridesData(token);
      return res;
    } catch (err) {
      throw new Error(extractConvexErrorMessage(err));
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
          loadHomeHighlightsData(session.sessionToken),
        ]);
        setBannerMessage({
          tone: 'ok',
          text: `Versión "${action.version.versionLabel || verId}" de "${action.document.title}" publicada y verificada.`,
        });
        return;
      }

      if (action.type === 'change_document_status') {
        const docId = getDocumentId(action.document);
        await handleSetDocumentStatus(docId, action.nextStatus);
        await loadHomeHighlightsData(session.sessionToken);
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
  const selectedPublishableQueueItems = queue.filter(
    (q) => isItemEligibleForPublish(q) && q.selected
  );

  const libraryDestinationNavItems: LibraryDestinationNavItem[] =
    SIDEBAR_DESTINATIONS.map((dest) => ({
      slug: dest.slug,
      label: dest.label,
      shortLabel: dest.shortLabel,
      count: documents.filter((d) => d.categorySlug === dest.slug).length,
    }));

  const visibleHighlightsCount = homeHighlights.filter(
    (h) => h.isVisibleOnHome
  ).length;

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
    if (pendingConfirm.type === 'change_document_status') {
      const { document: doc, nextStatus, isInHighlights } = pendingConfirm;
      if (nextStatus === 'publicado') {
        return {
          title: 'Confirmar publicación de documento',
          description: `El documento "${doc.title}" pasará a estado publicado y quedará visible en ComunDoc Android.`,
          items: [doc.title],
          warningNote:
            'Asegúrate de haber revisado sus metadatos y su versión activa antes de publicar.',
          confirmLabel: 'Confirmar publicación',
          tone: 'primary' as const,
        };
      }
      const actionVerb =
        nextStatus === 'borrador' ? 'despublicar a borrador' : 'archivar';
      return {
        title:
          nextStatus === 'borrador'
            ? 'Confirmar paso a borrador'
            : 'Confirmar archivado de documento',
        description: `Vas a ${actionVerb} el documento "${doc.title}". Dejará de distribuirse en la sincronización pública de ComunDoc Android.`,
        items: [doc.title],
        warningNote: isInHighlights
          ? 'Atención: este documento figura actualmente en Novedades de Inicio. Si lo retiras de publicación, ComunDoc Android lo ocultará automáticamente del bloque Novedades.'
          : 'El contenido y sus versiones se conservan íntegros en Convex; podrás volver a publicarlo cuando lo necesites.',
        confirmLabel:
          nextStatus === 'borrador' ? 'Pasar a borrador' : 'Archivar documento',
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

  const handleSelectSection = (section: AppSection) => {
    setActiveSection(section);
    if (!session) return;
    if (section === 'dashboard') {
      void loadDocuments(session.sessionToken);
      void loadHomeHighlightsData(session.sessionToken);
      void loadAuthorizedDevices(session.sessionToken);
    } else if (section === 'catalog') {
      void loadDocuments(session.sessionToken);
      void loadAuthorPortraits(session.sessionToken);
    } else if (section === 'highlights') {
      void loadHomeHighlightsData(session.sessionToken);
    } else if (section === 'ephemerides') {
      void loadEphemeridesData(session.sessionToken);
    } else if (section === 'security') {
      void loadAuthorizedDevices(session.sessionToken);
    }
  };

  const handleSelectLibraryDestination = (
    slug: string,
    nextStatus: '' | DocumentStatus = ''
  ) => {
    setCategoryFilter(slug);
    setStatusFilter(nextStatus);
    setActiveSection('catalog');
    if (session) {
      void loadDocuments(session.sessionToken);
      if (slug === 'discursos') {
        void loadAuthorPortraits(session.sessionToken);
      }
    }
  };

  const bannerElement = bannerMessage ? (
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
        className="shrink-0 text-xs font-semibold underline"
      >
        Ocultar
      </button>
    </div>
  ) : null;

  return (
    <>
      <AdminShell
        activeSection={activeSection}
        activeLibraryCategory={categoryFilter}
        username={session.username}
        queueCount={queue.length}
        visibleHighlightsCount={visibleHighlightsCount}
        ephemeridesCount={ephemeridesSummary?.publishedCount}
        activeDevicesCount={authorizedDevices?.activeDeviceCount}
        maxDevicesLimit={authorizedDevices?.maxActiveDevices}
        totalDocumentsCount={documents.length}
        libraryDestinations={libraryDestinationNavItems}
        onSelectSection={handleSelectSection}
        onSelectLibraryDestination={(slug) =>
          handleSelectLibraryDestination(slug, '')
        }
        onSignOut={() => void handleSignOut()}
        banner={bannerElement}
      >
        {activeSection === 'dashboard' && (
          <AdminHomeView
            username={session.username}
            categories={categories}
            categoriesLoaded={categoriesLoaded}
            missingCategoryLabels={missingCategoryLabels}
            documents={documents}
            docsLoading={docsLoading}
            docsError={docsError}
            portraits={authorPortraits}
            homeHighlights={homeHighlights}
            highlightsLoading={highlightsLoading}
            devicesData={authorizedDevices}
            queue={queue}
            onRefreshAll={() => {
              void loadCategories(session.sessionToken);
              void loadDocuments(session.sessionToken);
              void loadAuthorPortraits(session.sessionToken);
              void loadHomeHighlightsData(session.sessionToken);
              void loadAuthorizedDevices(session.sessionToken);
            }}
            onOpenInitializeCategories={handleOpenInitializeCategories}
            onOpenLibraryDestination={(slug, st) =>
              handleSelectLibraryDestination(slug, st ?? '')
            }
            onOpenDocumentInLibrary={(docId, slug) =>
              handleOpenExistingDocument(docId, slug)
            }
            onNavigateSection={handleSelectSection}
          />
        )}

        {activeSection === 'catalog' && (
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
            portraits={authorPortraits}
            portraitsLoading={portraitsLoading}
            portraitsError={portraitsError}
            onRefreshPortraits={() =>
              void loadAuthorPortraits(session.sessionToken)
            }
            onUploadPortrait={handleUploadAuthorPortrait}
            onRemovePortrait={handleRemoveAuthorPortrait}
            onStatusFilterChange={(next) => setStatusFilter(next)}
            onCategoryFilterChange={(next) => setCategoryFilter(next)}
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
            onUpdateDocumentMetadata={handleUpdateDocumentMetadata}
            onRequestSetDocumentStatus={(doc, nextStatus) => {
              const docId = getDocumentId(doc);
              const isInHighlights = homeHighlights.some(
                (h) => h.targetType === 'document' && h.targetId === docId
              );
              setPendingConfirm({
                type: 'change_document_status',
                document: doc,
                nextStatus,
                isInHighlights,
              });
            }}
            onSaveNewVersionDraft={handleSaveNewVersionDraft}
          />
        )}

        {activeSection === 'upload' && (
          <UploadWorkspace
            categories={categories}
            categoriesLoaded={categoriesLoaded}
            categoriesError={categoriesError}
            missingCategoryLabels={missingCategoryLabels}
            portraits={authorPortraits}
            onRetryCategories={() => void loadCategories(session.sessionToken)}
            onOpenInitializeCategories={handleOpenInitializeCategories}
            queue={queue}
            activeItemId={uploadActiveItemId}
            activeStep={uploadActiveStep}
            onSelectActiveItem={setUploadActiveItemId}
            onSelectStep={setUploadActiveStep}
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
            onUpdateSections={handleUpdateQueueSections}
            onReparseWithProfile={handleReparseWithProfile}
            onToggleStructuralReview={handleToggleStructuralReview}
            onRecheckDuplicate={handleRecheckDuplicate}
            onRequestSaveDrafts={(explicitIds) => {
              const targetIds =
                explicitIds && explicitIds.length > 0
                  ? explicitIds
                  : selectedValidQueueItems.map((q) => q.localId);
              if (targetIds.length === 0) return;
              setPendingConfirm({
                type: 'save_drafts',
                itemIds: targetIds,
              });
            }}
            onRequestPublishSelected={(explicitIds) => {
              const targetIds =
                explicitIds && explicitIds.length > 0
                  ? explicitIds.filter((id) => {
                      const item = queue.find((q) => q.localId === id);
                      return item ? isItemEligibleForPublish(item) : false;
                    })
                  : selectedPublishableQueueItems.map((q) => q.localId);
              if (targetIds.length === 0) {
                setBannerMessage({
                  tone: 'error',
                  text: 'Confirma primero las alertas estructurales pendientes antes de publicar.',
                });
                return;
              }
              setPendingConfirm({
                type: 'publish_queue',
                itemIds: targetIds,
              });
            }}
            onRetryItem={(id) => void handleRetryItem(id)}
            onOpenExistingDocument={(docId) => handleOpenExistingDocument(docId)}
          />
        )}

        {activeSection === 'highlights' && (
          <HomeHighlightsView
            highlights={homeHighlights}
            candidates={homeCandidates}
            categories={categories}
            loading={highlightsLoading}
            error={highlightsError}
            onRefresh={() => void loadHomeHighlightsData(session.sessionToken)}
            onAddHighlight={handleAddHomeHighlight}
            onReorderHighlights={handleReorderHomeHighlights}
            onToggleFeatured={handleToggleFeaturedHighlight}
            onRemoveHighlight={handleRemoveHomeHighlight}
          />
        )}

        {activeSection === 'ephemerides' && (
          <EphemeridesView
            records={ephemeridesRecords}
            summary={ephemeridesSummary}
            loading={ephemeridesLoading}
            error={ephemeridesError}
            onRefresh={() => void loadEphemeridesData(session.sessionToken)}
            onCreate={handleCreateEphemeris}
            onUpdate={handleUpdateEphemeris}
            onDelete={handleDeleteEphemeris}
            onPreviewScopeCount={handlePreviewEphemerisScopeCount}
            onImportBatch={handleImportEphemeridesBatch}
          />
        )}

        {activeSection === 'security' && (
          <SecurityView
            session={session}
            allowedOrigin={securityGate?.allowedOrigin}
            enforcementMode={securityGate?.enforcementMode}
            pwaInstall={pwaInstall}
            devicesData={authorizedDevices}
            devicesLoading={devicesLoading}
            devicesError={devicesError}
            onRefreshDevices={() =>
              void loadAuthorizedDevices(session.sessionToken)
            }
            onUpdateDeviceLimit={handleUpdateDeviceLimit}
            onRevokeDevice={handleRevokeDevice}
            onRenameDevice={handleRenameDevice}
            onUpdateCredential={handleUpdateCredential}
            onSignOut={() => void handleSignOut()}
          />
        )}
      </AdminShell>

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
    </>
  );
}
