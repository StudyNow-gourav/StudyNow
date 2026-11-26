export const CLASS_LEVELS = [
  'Class 5th',
  'Class 6th',
  'Class 7th',
  'Class 8th',
  'Class 9th',
  'Class 10th',
  'Class 11th',
  'Class 12th',
] as const;

export const SUBJECT_CATEGORIES = [
  'Physics',
  'Chemistry',
  'Biology',
  'Math',
  'Science',
  'Social Science',
  'English',
  'Hindi',
  'Computer Science',
  'History',
  'Geography',
  'Economics',
  'Psychology',
  'Sociology',
  'Political Science',
  'Commerce',
  'Business Studies',
  'Accounts',
  'Physical Education',
] as const;

export function toCategoryTag(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, '-');
}

const SUBJECT_ALIASES: Record<string, string[]> = {
  math: ['math', 'maths', 'mathematics', 'algebra', 'geometry', 'calculus'],
  'social-science': ['social-science', 'social science', 'sst', 'civics', 'social studies'],
  science: ['science', 'general science'],
  physics: ['physics', 'mechanics', 'optics', 'electromagnetism'],
  chemistry: ['chemistry', 'chem', 'organic', 'inorganic'],
  biology: ['biology', 'bio', 'botany', 'zoology'],
  'computer-science': ['computer-science', 'computer science', 'cs', 'coding', 'programming'],
  english: ['english', 'grammar', 'literature'],
  hindi: ['hindi'],
  history: ['history'],
  geography: ['geography'],
  economics: ['economics', 'econ'],
  psychology: ['psychology', 'psych'],
  sociology: ['sociology'],
  'political-science': ['political-science', 'political science', 'pol science', 'polity', 'civics'],
  commerce: ['commerce'],
  'business-studies': ['business-studies', 'business studies', 'bussiness studies', 'bst'],
  accounts: ['accounts', 'accountancy', 'accounting'],
  'physical-education': ['physical-education', 'physical education', 'pe', 'sports'],
};

export interface FilterableStudyItem {
  title: string;
  excerpt?: string;
  description?: string;
  tags: string[];
  updatedAt?: Date;
}

export function extractClassNumber(tags: string[]): number {
  for (const tag of tags) {
    const match = tag.toLowerCase().match(/(?:class[- ]?)?(\d{1,2})(?:th)?$/);
    if (match) {
      const n = Number(match[1]);
      if (n >= 5 && n <= 12) return n;
    }
  }
  return 99;
}

export function getClassMatchScore(item: FilterableStudyItem, selectedClass: string): number {
  if (!selectedClass) return 0;
  const numMatch = selectedClass.match(/\d+/);
  const num = numMatch ? numMatch[0] : '';
  const slug = toCategoryTag(selectedClass);
  const altSlug = num ? `class-${num}` : '';
  const ordinal = num ? `${num}th` : '';

  const tagsLower = item.tags.map((t) => t.toLowerCase());
  if (tagsLower.includes(slug)) return 4;
  if (
    tagsLower.some(
      (t) =>
        t === altSlug ||
        (ordinal && t === ordinal) ||
        (num && t === `class${num}`) ||
        (num && t === `class ${num}`) ||
        t === selectedClass.toLowerCase()
    )
  ) {
    return 3;
  }

  const titleLower = item.title.toLowerCase();
  const classRegex = num ? new RegExp(`\\b(class\\s*${num}(th)?|${num}th\\s+class)\\b`, 'i') : null;
  if (classRegex ? classRegex.test(titleLower) : titleLower.includes(selectedClass.toLowerCase())) {
    return 2;
  }

  const bodyLower = `${item.excerpt || ''} ${item.description || ''}`.toLowerCase();
  if (classRegex ? classRegex.test(bodyLower) : bodyLower.includes(selectedClass.toLowerCase())) {
    return 1;
  }
  return 0;
}

export function getSubjectMatchScore(item: FilterableStudyItem, selectedSubject: string): number {
  if (!selectedSubject) return 0;
  const slug = toCategoryTag(selectedSubject);
  const aliases = SUBJECT_ALIASES[slug] || [slug, selectedSubject.toLowerCase()];

  const tagsLower = item.tags.map((t) => t.toLowerCase());
  if (tagsLower.includes(slug)) return 4;
  if (
    tagsLower.some((t) =>
      aliases.some((alias) => t === alias || t === alias.replace(/\s+/g, '-'))
    )
  ) {
    return 3;
  }

  const titleLower = item.title.toLowerCase();
  const matchesAlias = (text: string) =>
    aliases.some((alias) => {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
    });

  if (matchesAlias(titleLower)) return 2;
  const bodyLower = `${item.excerpt || ''} ${item.description || ''}`.toLowerCase();
  if (matchesAlias(bodyLower)) return 1;
  return 0;
}

export function matchesClassLevel(item: FilterableStudyItem, selectedClass: string): boolean {
  if (!selectedClass) return true;
  return getClassMatchScore(item, selectedClass) > 0;
}

export function matchesSubjectCategory(item: FilterableStudyItem, selectedSubject: string): boolean {
  if (!selectedSubject) return true;
  return getSubjectMatchScore(item, selectedSubject) > 0;
}

export function sortByClassAndCategory<T extends FilterableStudyItem>(
  items: T[],
  selectedClass: string,
  selectedSubject: string
): T[] {
  if (!selectedClass && !selectedSubject) return items;
  return [...items].sort((a, b) => {
    const scoreA =
      getSubjectMatchScore(a, selectedSubject) * 10 + getClassMatchScore(a, selectedClass) * 10;
    const scoreB =
      getSubjectMatchScore(b, selectedSubject) * 10 + getClassMatchScore(b, selectedClass) * 10;
    if (scoreB !== scoreA) return scoreB - scoreA;

    const classA = extractClassNumber(a.tags);
    const classB = extractClassNumber(b.tags);
    if (classA !== classB) return classA - classB;

    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;

    return (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0);
  });
}
