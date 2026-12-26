import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import {
  AdminShell,
  type AppSection,
  type LibraryDestinationNavItem,
} from '../../src/components/AdminShell.tsx';
import { AdminHomeView } from '../../src/components/AdminHomeView.tsx';
import { CatalogView } from '../../src/components/CatalogView.tsx';
import { UploadWorkspace } from '../../src/components/UploadWorkspace.tsx';
import { HomeHighlightsView } from '../../src/components/HomeHighlightsView.tsx';
import { SecurityView } from '../../src/components/SecurityView.tsx';
import {
  SYNTHETIC_CANDIDATES,
  SYNTHETIC_CATEGORIES,
  SYNTHETIC_CONSTITUTION_SECTIONS,
  SYNTHETIC_DEVICES,
  SYNTHETIC_DOCUMENTS,
  SYNTHETIC_HIGHLIGHTS,
  SYNTHETIC_PORTRAITS,
  SYNTHETIC_QUEUE,
  SYNTHETIC_SESSION,
  SYNTHETIC_VERSIONS,
} from './fixtures.ts';

const noop = () => {};
const noopAsync = async () => {};

const DEST_ITEMS: LibraryDestinationNavItem[] = [
  { slug: 'partido', label: 'Partido', shortLabel: 'Partido', count: 1 },
  {
    slug: 'congresos_y_plenos',
    label: 'Congresos y Plenos',
    shortLabel: 'Congresos y Plenos',
    count: 2,
  },
  { slug: 'discursos', label: 'Discursos', shortLabel: 'Discursos', count: 3 },
  {
    slug: 'legislacion',
    label: 'Legislación',
    shortLabel: 'Legislación',
    count: 3,
  },
  {
    slug: 'transformaciones_economicas_sociales',
    label: 'Transformaciones Económicas y Sociales',
    shortLabel: 'Transformaciones (23 ejes)',
    count: 1,
  },
  {
    slug: 'materiales_de_estudio',
    label: 'Materiales de Estudio',
    shortLabel: 'Materiales de Estudio',
    count: 1,
  },
];

function HarnessRoot() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view') || 'dashboard';

  const sectionMap: Record<string, AppSection> = {
    dashboard: 'dashboard',
    'catalog-legislacion': 'catalog',
    'catalog-discursos': 'catalog',
    'upload-classify': 'upload',
    'upload-preview': 'upload',
    highlights: 'highlights',
    security: 'security',
  };

  const activeSection: AppSection = sectionMap[view] || 'dashboard';
  const activeCategory =
    view === 'catalog-legislacion'
      ? 'legislacion'
      : view === 'catalog-discursos'
        ? 'discursos'
        : '';

  return (
    <AdminShell
      activeSection={activeSection}
      activeLibraryCategory={activeCategory}
      username={SYNTHETIC_SESSION.username}
      queueCount={SYNTHETIC_QUEUE.length}
      visibleHighlightsCount={SYNTHETIC_HIGHLIGHTS.length}
      activeDevicesCount={SYNTHETIC_DEVICES.activeDeviceCount}
      maxDevicesLimit={SYNTHETIC_DEVICES.maxActiveDevices}
      totalDocumentsCount={SYNTHETIC_DOCUMENTS.length}
      libraryDestinations={DEST_ITEMS}
      onSelectSection={noop}
      onSelectLibraryDestination={noop}
      onSignOut={noop}
    >
      {view === 'dashboard' && (
        <AdminHomeView
          username={SYNTHETIC_SESSION.username}
          categories={SYNTHETIC_CATEGORIES}
          categoriesLoaded
          missingCategoryLabels={[]}
          documents={SYNTHETIC_DOCUMENTS}
          docsLoading={false}
          portraits={SYNTHETIC_PORTRAITS}
          homeHighlights={SYNTHETIC_HIGHLIGHTS}
          highlightsLoading={false}
          devicesData={SYNTHETIC_DEVICES}
          queue={SYNTHETIC_QUEUE}
          onRefreshAll={noop}
          onOpenInitializeCategories={noop}
          onOpenLibraryDestination={noop}
          onOpenDocumentInLibrary={noop}
          onNavigateSection={noop}
        />
      )}

      {(view === 'catalog-legislacion' || view === 'catalog-discursos') && (
        <CatalogView
          categories={SYNTHETIC_CATEGORIES}
          categoriesLoaded
          missingCategoryLabels={[]}
          onOpenInitializeCategories={noop}
          documents={SYNTHETIC_DOCUMENTS}
          loading={false}
          statusFilter=""
          categoryFilter={activeCategory}
          selectedDocumentId={
            view === 'catalog-legislacion' ? 'doc-constitucion' : null
          }
          versions={SYNTHETIC_VERSIONS}
          versionsLoading={false}
          selectedVersionId="ver-const-v1"
          sections={SYNTHETIC_CONSTITUTION_SECTIONS}
          sectionsLoading={false}
          portraits={SYNTHETIC_PORTRAITS}
          portraitsLoading={false}
          onRefreshPortraits={noop}
          onUploadPortrait={noopAsync}
          onRemovePortrait={noopAsync}
          onStatusFilterChange={noop}
          onCategoryFilterChange={noop}
          onRefresh={noop}
          onSelectDocument={noop}
          onSelectVersion={noop}
          onRequestPublishDraft={noop}
          onUpdateDocumentMetadata={noopAsync}
          onRequestSetDocumentStatus={noop}
          onSaveNewVersionDraft={noopAsync}
        />
      )}

      {(view === 'upload-classify' || view === 'upload-preview') && (
        <UploadWorkspace
          categories={SYNTHETIC_CATEGORIES}
          categoriesLoaded
          missingCategoryLabels={[]}
          portraits={SYNTHETIC_PORTRAITS}
          onRetryCategories={noop}
          onOpenInitializeCategories={noop}
          queue={SYNTHETIC_QUEUE}
          activeItemId={
            view === 'upload-preview' ? 'queue-trans' : 'queue-const'
          }
          activeStep={view === 'upload-preview' ? 'structure' : 'classify'}
          onSelectActiveItem={noop}
          onSelectStep={noop}
          manifestEntries={[]}
          batchBusy={false}
          onAddTextFiles={noop}
          onAttachManifestFile={noop}
          onClearManifest={noop}
          onToggleItemSelection={noop}
          onToggleSelectAllValid={noop}
          onRemoveItem={noop}
          onUpdateMetadata={noop}
          onUpdateSections={noop}
          onReparseWithProfile={noop}
          onToggleStructuralReview={noop}
          onRecheckDuplicate={noop}
          onRequestSaveDrafts={noop}
          onRequestPublishSelected={noop}
          onRetryItem={noop}
          onOpenExistingDocument={noop}
        />
      )}

      {view === 'highlights' && (
        <HomeHighlightsView
          highlights={SYNTHETIC_HIGHLIGHTS}
          candidates={SYNTHETIC_CANDIDATES}
          categories={SYNTHETIC_CATEGORIES}
          loading={false}
          onRefresh={noop}
          onAddHighlight={noopAsync}
          onReorderHighlights={noopAsync}
          onToggleFeatured={noopAsync}
          onRemoveHighlight={noopAsync}
        />
      )}

      {view === 'security' && (
        <SecurityView
          session={SYNTHETIC_SESSION}
          allowedOrigin="https://comundoc-admin.vercel.app"
          enforcementMode="strict"
          devicesData={SYNTHETIC_DEVICES}
          devicesLoading={false}
          onRefreshDevices={noop}
          onUpdateDeviceLimit={noopAsync}
          onRevokeDevice={noopAsync}
          onRenameDevice={noopAsync}
          onUpdateCredential={noopAsync}
          onSignOut={noop}
        />
      )}
    </AdminShell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HarnessRoot />
  </StrictMode>
);
