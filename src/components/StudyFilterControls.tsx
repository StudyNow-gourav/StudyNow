import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, GraduationCap, Search, X } from 'lucide-react';
import { CLASS_LEVELS, SUBJECT_CATEGORIES } from '../lib/studyCategories';

interface ClassSearchInputProps {
  selectedClass: string;
  onSelectClass: (nextClass: string) => void;
  searchQuery: string;
  onSearchChange: (nextQuery: string) => void;
  placeholder?: string;
}

export function ClassSearchInput({
  selectedClass,
  onSelectClass,
  searchQuery,
  onSearchChange,
  placeholder = 'Filter notes...',
}: ClassSearchInputProps) {
  return (
    <div className="flex items-center gap-2 w-full sm:w-auto">
      {/* Small Class Selector on the left side of Filter notes */}
      <div className="relative shrink-0">
        <GraduationCap className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <select
          aria-label="Filter by class"
          value={selectedClass}
          onChange={(e) => onSelectClass(e.target.value)}
          className={`min-h-[40px] sm:min-h-[34px] pl-7 pr-6 py-1.5 text-xs font-medium rounded-lg border transition-colors appearance-none cursor-pointer focus:outline-none focus:border-blue-600 ${
            selectedClass
              ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-blue-700 dark:text-blue-300'
              : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-600'
          }`}
        >
          <option value="">All Classes</option>
          {CLASS_LEVELS.map((cls) => (
            <option key={cls} value={cls}>
              {cls}
            </option>
          ))}
        </select>
        <ChevronDown className="w-3 h-3 text-zinc-400 dark:text-zinc-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
      </div>

      {/* Filter notes search input */}
      <div className="relative flex-1 min-w-0 sm:flex-none">
        <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={placeholder}
          className="min-h-[40px] sm:min-h-[34px] pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-600 w-full sm:w-48"
        />
      </div>
    </div>
  );
}

interface CategorySlideBarProps {
  selectedCategory: string;
  onSelectCategory: (nextCategory: string) => void;
}

export function CategorySlideBar({
  selectedCategory,
  onSelectCategory,
}: CategorySlideBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <div
      ref={containerRef}
      className="relative flex items-center gap-2.5 pb-4 mb-5 border-b border-zinc-200/80 dark:border-zinc-800/80"
    >
      {/* "Select category" trigger that opens small subjects menu */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] sm:min-h-[34px] py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            selectedCategory || menuOpen
              ? 'bg-blue-600 text-white border-blue-600'
              : 'bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:border-blue-500'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          <span>{selectedCategory ? `Select category: ${selectedCategory}` : 'Select category'}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${
              menuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {menuOpen && (
          <div
            role="menu"
            aria-label="Subject categories"
            className="absolute left-0 top-full mt-2 w-[calc(100vw-2rem)] max-w-xs sm:w-80 z-30 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-lg p-2.5"
          >
            <div className="flex items-center justify-between px-1.5 pb-2 mb-2 border-b border-zinc-100 dark:border-zinc-800">
              <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                Subjects
              </span>
              {selectedCategory && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectCategory('');
                    setMenuOpen(false);
                  }}
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1 max-h-72 overflow-y-auto pr-0.5">
              {SUBJECT_CATEGORIES.map((subject) => {
                const active = selectedCategory === subject;
                return (
                  <button
                    key={subject}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onSelectCategory(active ? '' : subject);
                      setMenuOpen(false);
                    }}
                    className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-lg text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white font-medium'
                        : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <span className="truncate">{subject}</span>
                    {active && <Check className="w-3.5 h-3.5 shrink-0 ml-1" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Optional Clear button when a category is active */}
      {selectedCategory && (
        <button
          type="button"
          onClick={() => onSelectCategory('')}
          title="Clear category"
          className="shrink-0 inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
        >
          <X className="w-3 h-3" />
          <span>Clear</span>
        </button>
      )}
    </div>
  );
}
