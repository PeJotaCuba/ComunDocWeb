import { useEffect, useState, type ReactNode } from 'react';
import {
  BookOpen,
  CalendarDays,
  FileUp,
  Home,
  Library,
  LogOut,
  Menu,
  Scale,
  ShieldCheck,
  Star,
  Landmark,
  Mic,
  TrendingUp,
  Flag,
  X,
} from 'lucide-react';
import {
  CONVEX_DEPLOYMENT_URL,
  OFFICIAL_ICON_PATH,
  type KnownCategorySlug,
} from '../types/comundoc.ts';

export type AppSection =
  | 'dashboard'
  | 'catalog'
  | 'upload'
  | 'highlights'
  | 'ephemerides'
  | 'security';

export interface LibraryDestinationNavItem {
  slug: KnownCategorySlug;
  label: string;
  shortLabel: string;
  count: number;
}

interface AdminShellProps {
  activeSection: AppSection;
  activeLibraryCategory: string;
  username: string;
  queueCount: number;
  visibleHighlightsCount: number;
  ephemeridesCount?: number;
  activeDevicesCount?: number;
  maxDevicesLimit?: number;
  totalDocumentsCount: number;
  libraryDestinations: LibraryDestinationNavItem[];
  onSelectSection: (section: AppSection) => void;
  onSelectLibraryDestination: (categorySlug: string) => void;
  onSignOut: () => void;
  banner?: ReactNode;
  children: ReactNode;
}

function destinationIcon(slug: KnownCategorySlug) {
  switch (slug) {
    case 'partido':
      return Flag;
    case 'congresos_y_plenos':
      return Landmark;
    case 'discursos':
      return Mic;
    case 'legislacion':
      return Scale;
    case 'transformaciones_economicas_sociales':
      return TrendingUp;
    case 'materiales_de_estudio':
      return BookOpen;
  }
}

export function AdminShell({
  activeSection,
  activeLibraryCategory,
  username,
  queueCount,
  visibleHighlightsCount,
  ephemeridesCount,
  activeDevicesCount,
  maxDevicesLimit,
  totalDocumentsCount,
  libraryDestinations,
  onSelectSection,
  onSelectLibraryDestination,
  onSignOut,
  banner,
  children,
}: AdminShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const activeCategoryMeta = libraryDestinations.find(
    (d) => d.slug === activeLibraryCategory
  );

  const breadcrumb = (() => {
    switch (activeSection) {
      case 'dashboard':
        return { primary: 'Inicio del panel', secondary: undefined };
      case 'catalog':
        return {
          primary: 'Biblioteca',
          secondary: activeCategoryMeta
            ? activeCategoryMeta.label
            : 'Todos los documentos',
        };
      case 'upload':
        return { primary: 'Importar TXT', secondary: 'Flujo editorial guiado' };
      case 'highlights':
        return { primary: 'Novedades', secondary: 'Inicio de ComunDoc Android' };
      case 'ephemerides':
        return {
          primary: 'Efemérides y Conmemoraciones',
          secondary: 'Carrusel diario · America/Havana',
        };
      case 'security':
        return { primary: 'Seguridad', secondary: 'Acceso y dispositivos' };
    }
  })();

  const handleNavSection = (section: AppSection) => {
    onSelectSection(section);
    setMobileMenuOpen(false);
  };

  const handleNavLibrary = (slug: string) => {
    onSelectLibraryDestination(slug);
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-white">
      {/* Identidad institucional ComunDoc */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E2DDD2] px-4">
        <button
          type="button"
          onClick={() => handleNavSection('dashboard')}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <img
            src={OFFICIAL_ICON_PATH}
            alt="ComunDoc"
            width={30}
            height={30}
            referrerPolicy="no-referrer"
            className="h-7 w-7 shrink-0 rounded-md object-cover"
          />
          <div className="min-w-0 leading-tight">
            <span className="font-editorial block truncate text-base font-bold tracking-tight text-[#0C3168]">
              ComunDoc
            </span>
            <span className="block truncate text-[11px] font-medium text-[#667080]">
              Panel editorial
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Cerrar menú de navegación"
          className="flex h-10 w-10 items-center justify-center text-[#4C586A] hover:bg-[#F3EFE7] hover:text-[#17202E] lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navegación agrupada */}
      <nav
        aria-label="Navegación principal del panel"
        className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
      >
        {/* Grupo 1: Panel */}
        <div className="space-y-0.5">
          <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-[#667080]">
            Resumen
          </p>
          <button
            type="button"
            onClick={() => handleNavSection('dashboard')}
            aria-current={activeSection === 'dashboard' ? 'page' : undefined}
            className={`flex min-h-[40px] w-full items-center justify-between gap-2.5 px-2.5 py-2 text-left text-sm transition-colors ${
              activeSection === 'dashboard'
                ? 'bg-[#EDF2F8] font-semibold text-[#0C3168]'
                : 'font-medium text-[#17202E] hover:bg-[#F3EFE7]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Home className="h-4 w-4 shrink-0" />
              <span className="truncate">Inicio del panel</span>
            </span>
          </button>
        </div>

        {/* Grupo 2: Biblioteca con 6 destinos */}
        <div className="space-y-0.5 border-t border-[#E2DDD2] pt-4">
          <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-[#667080]">
            Biblioteca (6 destinos)
          </p>
          <button
            type="button"
            onClick={() => handleNavLibrary('')}
            aria-current={
              activeSection === 'catalog' && activeLibraryCategory === ''
                ? 'page'
                : undefined
            }
            className={`flex min-h-[40px] w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-sm transition-colors ${
              activeSection === 'catalog' && activeLibraryCategory === ''
                ? 'bg-[#EDF2F8] font-semibold text-[#0C3168]'
                : 'font-medium text-[#17202E] hover:bg-[#F3EFE7]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Library className="h-4 w-4 shrink-0" />
              <span className="truncate">Todos los documentos</span>
            </span>
            <span className="font-mono text-xs tabular-nums text-[#667080]">
              {totalDocumentsCount}
            </span>
          </button>

          <div className="space-y-0.5 pl-1">
            {libraryDestinations.map((dest) => {
              const Icon = destinationIcon(dest.slug);
              const isActive =
                activeSection === 'catalog' &&
                activeLibraryCategory === dest.slug;
              return (
                <button
                  key={dest.slug}
                  type="button"
                  onClick={() => handleNavLibrary(dest.slug)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex min-h-[38px] w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    isActive
                      ? 'bg-[#EDF2F8] font-semibold text-[#0C3168]'
                      : 'text-[#4C586A] hover:bg-[#F3EFE7] hover:text-[#17202E]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{dest.shortLabel}</span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#667080]">
                    {dest.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Grupo 3: Edición y curación */}
        <div className="space-y-0.5 border-t border-[#E2DDD2] pt-4">
          <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-[#667080]">
            Edición y curación
          </p>
          <button
            type="button"
            onClick={() => handleNavSection('upload')}
            aria-current={activeSection === 'upload' ? 'page' : undefined}
            className={`flex min-h-[40px] w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-sm transition-colors ${
              activeSection === 'upload'
                ? 'bg-[#EDF2F8] font-semibold text-[#0C3168]'
                : 'font-medium text-[#17202E] hover:bg-[#F3EFE7]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <FileUp className="h-4 w-4 shrink-0" />
              <span className="truncate">Importar TXT</span>
            </span>
            {queueCount > 0 && (
              <span className="font-mono text-xs font-semibold tabular-nums text-[#0C3168]">
                {queueCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleNavSection('highlights')}
            aria-current={activeSection === 'highlights' ? 'page' : undefined}
            className={`flex min-h-[40px] w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-sm transition-colors ${
              activeSection === 'highlights'
                ? 'bg-[#EDF2F8] font-semibold text-[#0C3168]'
                : 'font-medium text-[#17202E] hover:bg-[#F3EFE7]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Star className="h-4 w-4 shrink-0" />
              <span className="truncate">Novedades</span>
            </span>
            <span className="font-mono text-xs tabular-nums text-[#667080]">
              {visibleHighlightsCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleNavSection('ephemerides')}
            aria-current={activeSection === 'ephemerides' ? 'page' : undefined}
            className={`flex min-h-[40px] w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-sm transition-colors ${
              activeSection === 'ephemerides'
                ? 'bg-[#EDF2F8] font-semibold text-[#0C3168]'
                : 'font-medium text-[#17202E] hover:bg-[#F3EFE7]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <CalendarDays className="h-4 w-4 shrink-0" />
              <span className="truncate">Efemérides y Conmemoraciones</span>
            </span>
            {typeof ephemeridesCount === 'number' && (
              <span className="font-mono text-xs tabular-nums text-[#667080]">
                {ephemeridesCount}
              </span>
            )}
          </button>
        </div>

        {/* Grupo 4: Seguridad */}
        <div className="space-y-0.5 border-t border-[#E2DDD2] pt-4">
          <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-[#667080]">
            Cuenta y acceso
          </p>
          <button
            type="button"
            onClick={() => handleNavSection('security')}
            aria-current={activeSection === 'security' ? 'page' : undefined}
            className={`flex min-h-[40px] w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-sm transition-colors ${
              activeSection === 'security'
                ? 'bg-[#EDF2F8] font-semibold text-[#0C3168]'
                : 'font-medium text-[#17202E] hover:bg-[#F3EFE7]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span className="truncate">Seguridad</span>
            </span>
            {typeof activeDevicesCount === 'number' && (
              <span className="font-mono text-xs tabular-nums text-[#667080]">
                {activeDevicesCount}/{maxDevicesLimit ?? 3}
              </span>
            )}
          </button>
        </div>
      </nav>

      {/* Pie discreto de usuario */}
      <div className="shrink-0 border-t border-[#E2DDD2] px-4 py-3 text-xs text-[#4C586A]">
        <p className="truncate font-semibold text-[#17202E]">{username}</p>
        <p className="mt-0.5 truncate font-mono text-[11px] text-[#667080]">
          Sesión protegida en memoria
        </p>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#FAF8F4] text-[#17202E]">
      {/* Sidebar fijo en escritorio */}
      <aside
        aria-label="Barra lateral de navegación"
        className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-[#E2DDD2] bg-white lg:block"
      >
        {renderSidebarContent()}
      </aside>

      {/* Cajón colapsable en móvil/tablet */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menú de navegación"
        >
          <div
            className="fixed inset-0 bg-[#17202E]/45"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-[#E2DDD2] bg-white">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Columna principal */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Barra superior contextual de 1 línea */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#E2DDD2] bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menú de navegación"
              className="flex h-10 w-10 shrink-0 items-center justify-center border border-[#E2DDD2] bg-white text-[#17202E] hover:bg-[#F3EFE7] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="truncate font-semibold text-[#17202E]">
                {breadcrumb.primary}
              </span>
              {breadcrumb.secondary && (
                <>
                  <span
                    aria-hidden="true"
                    className="hidden text-[#C9C2B3] sm:inline"
                  >
                    /
                  </span>
                  <span className="hidden truncate text-[#4C586A] sm:inline">
                    {breadcrumb.secondary}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {activeSection !== 'upload' && (
              <button
                type="button"
                onClick={() => handleNavSection('upload')}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap bg-[#0C3168] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D]"
              >
                <FileUp className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Importar TXT</span>
                <span className="sm:hidden">Importar</span>
              </button>
            )}
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap border border-[#C9C2B3] bg-white px-3 py-2 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cerrar sesión</span>
              <span className="sm:hidden">Salir</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          {banner}
          {children}
        </main>

        <footer className="border-t border-[#E2DDD2] bg-white px-4 py-3 text-xs text-[#667080] sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-2">
            <span>ComunDoc Admin · Panel editorial</span>
            <span className="font-mono text-[11px]">{CONVEX_DEPLOYMENT_URL}</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
