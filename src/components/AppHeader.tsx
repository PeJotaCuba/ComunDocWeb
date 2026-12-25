import { OFFICIAL_ICON_PATH } from '../types/comundoc.ts';

export type AppTab = 'upload' | 'catalog' | 'security';

interface AppHeaderProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onSignOut: () => void;
}

export function AppHeader({
  activeTab,
  onSelectTab,
  onSignOut,
}: AppHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E0DBD0] bg-white">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        <div className="flex shrink-0 items-center gap-2.5">
          <img
            src={OFFICIAL_ICON_PATH}
            alt="ComunDoc"
            width={28}
            height={28}
            referrerPolicy="no-referrer"
            className="h-7 w-7 rounded-md object-cover"
          />
          <span className="whitespace-nowrap text-lg font-bold tracking-tight text-[#0C3168]">
            ComunDoc Admin
          </span>
        </div>

        <nav
          aria-label="Navegación principal"
          className="flex items-center gap-6 sm:gap-8"
        >
          {(
            [
              { id: 'upload', label: 'Cargar documentos' },
              { id: 'catalog', label: 'Borradores / publicados' },
              { id: 'security', label: 'Seguridad' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative h-14 shrink-0 whitespace-nowrap text-sm font-medium transition-colors ${
                activeTab === item.id
                  ? 'text-[#0C3168]'
                  : 'text-[#525E70] hover:text-[#17202E]'
              }`}
            >
              {item.label}
              {activeTab === item.id && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#0C3168]"
                />
              )}
            </button>
          ))}
        </nav>

        <button
          type="button"
          onClick={onSignOut}
          className="shrink-0 whitespace-nowrap border border-[#C9C2B3] bg-white px-4 py-1.5 text-sm font-medium text-[#17202E] transition-colors hover:bg-[#F3F0E9]"
        >
          Cerrar sesión
        </button>
      </div>
    </header>
  );
}
