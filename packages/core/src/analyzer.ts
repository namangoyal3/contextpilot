import { readFileSync, readdirSync, existsSync, statSync } from 'fs';
import { join, basename } from 'path';
import type { ContextAnalysis, ContextSuggestion } from './types.js';

// ─── Context File Analyzer ───────────────────────────────────────────────────

/**
 * Each section is credited when a *heading* names it, or when several distinct
 * body keywords point at it. Matching loose keywords against the whole document
 * (`build`, `test`, `## `) credits every section of every markdown file, which
 * makes the score meaningless — a heading is the reliable signal.
 */
const IMPORTANT_SECTIONS = [
  {
    id: 'projectDescription',
    headings: ['overview', 'about', 'introduction', 'project', 'summary', 'what is'],
    keywords: ['this project', 'this repository', 'the application', 'purpose'],
    weight: 15,
  },
  {
    id: 'techStack',
    headings: ['tech stack', 'stack', 'technolog', 'dependencies', 'built with'],
    keywords: ['typescript', 'javascript', 'python', 'react', 'framework', 'runtime'],
    weight: 15,
  },
  {
    id: 'commands',
    headings: ['command', 'script', 'usage', 'development', 'getting started'],
    keywords: ['npm run', 'pnpm ', 'yarn ', 'bun run', 'make ', 'cargo ', 'pytest'],
    weight: 15,
  },
  {
    id: 'architecture',
    headings: ['architecture', 'structure', 'layout', 'organization', 'directory'],
    keywords: ['src/', 'app/', 'lib/', 'packages/', 'module', 'entry point'],
    weight: 15,
  },
  {
    id: 'conventions',
    headings: ['convention', 'style', 'guideline', 'standard', 'pattern', 'code style'],
    keywords: ['naming', 'camelcase', 'kebab-case', 'pascalcase', 'formatting', 'prefer '],
    weight: 15,
  },
  {
    id: 'guardrails',
    headings: ['guardrail', 'do not', "don't", 'constraint', 'rule', 'restriction'],
    keywords: ['do not ', "don't ", 'never ', 'avoid ', 'must not', 'forbidden'],
    weight: 15,
  },
  {
    id: 'references',
    headings: ['reference', 'resource', 'see also', 'further reading', 'link'],
    keywords: ['docs/', 'http://', 'https://', '@docs'],
    weight: 10,
  },
];

/** Two independent body keywords are required to credit a section without a heading. */
const KEYWORD_THRESHOLD = 2;

export function analyzeContextFile(filePath: string): ContextAnalysis {
  if (!existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  const stat = statSync(filePath);
  if (stat.isDirectory()) {
    throw new Error(`Not a file: ${filePath}`);
  }

  const content = readFileSync(filePath, 'utf-8');
  const lines = content.split('\n');
  const lowerContent = content.toLowerCase();
  // Headings only — `basename` also keeps this correct on Windows paths, which
  // splitting on '/' does not.
  const headings = lines
    .filter(l => /^\s{0,3}#{1,6}\s/.test(l) || /^\s*\*\*[^*]+\*\*\s*$/.test(l))
    .map(l => l.toLowerCase());
  const fileName = basename(filePath);
  const toolType = detectToolType(fileName);

  // Detect coverage
  const coverage: ContextAnalysis['coverage'] = {
    projectDescription: false,
    techStack: false,
    commands: false,
    architecture: false,
    conventions: false,
    guardrails: false,
    references: false,
  };

  const missingSections: string[] = [];

  for (const section of IMPORTANT_SECTIONS) {
    const inHeading = section.headings.some(h => headings.some(line => line.includes(h)));
    const keywordHits = section.keywords.filter(k => lowerContent.includes(k)).length;
    const found = inHeading || keywordHits >= KEYWORD_THRESHOLD;
    (coverage as Record<string, boolean>)[section.id] = found;
    if (!found) {
      missingSections.push(section.id);
    }
  }

  // Calculate completeness score
  let score = 0;
  for (const section of IMPORTANT_SECTIONS) {
    if ((coverage as Record<string, boolean>)[section.id]) {
      score += section.weight;
    }
  }

  // Calculate readability score
  const readabilityScore = calculateReadability(content, lines);

  // Generate suggestions
  const suggestions = generateAnalysisSuggestions(coverage, lines.length, content);

  return {
    filePath,
    toolType,
    fileSize: stat.size,
    lineCount: lines.length,
    completenessScore: score,
    coverage,
    missingSections,
    readabilityScore,
    suggestions,
  };
}

function detectToolType(fileName: string): ContextAnalysis['toolType'] {
  const name = fileName.toLowerCase();
  if (name === 'claude.md' || name === 'claude') return 'claude-code';
  if (name === '.cursorrules') return 'cursor';
  if (name.endsWith('.mdc')) return 'cursor';
  if (name.includes('aider')) return 'aider';
  if (name.includes('cline')) return 'cline';
  return 'custom';
}

function calculateReadability(content: string, lines: string[]): number {
  let score = 100;

  // Penalize very long lines
  const longLines = lines.filter(l => l.length > 120).length;
  score -= longLines * 2;

  // Penalize excessive empty lines
  const emptyLines = lines.filter(l => l.trim() === '').length;
  if (emptyLines > lines.length * 0.3) score -= 10;

  // Penalize too few sections (less than 3 identifiable sections)
  let sectionCount = 0;
  for (const line of lines) {
    if (line.startsWith('## ') || line.startsWith('### ')) sectionCount++;
  }
  if (sectionCount < 3) score -= 15;
  if (sectionCount >= 7) score += 5;

  // Bonus for including code examples
  if (content.includes('```')) score += 5;

  // Bonus for including a table
  if (content.includes('| ---')) score += 5;

  // Penalize very short files
  if (lines.length < 10) score -= 20;
  if (lines.length > 200) score -= 10;

  return Math.max(0, Math.min(100, score));
}

function generateAnalysisSuggestions(
  coverage: ContextAnalysis['coverage'],
  lineCount: number,
  content: string
): ContextSuggestion[] {
  const suggestions: ContextSuggestion[] = [];

  if (!coverage.projectDescription) {
    suggestions.push({
      severity: 'high',
      category: 'missing',
      message: 'Missing project description',
      details: "Add a brief description of what the project does and who it's for.",
    });
  }

  if (!coverage.techStack) {
    suggestions.push({
      severity: 'high',
      category: 'missing',
      message: 'Missing tech stack information',
      details: 'List your languages, frameworks, and key dependencies.',
    });
  }

  if (!coverage.commands) {
    suggestions.push({
      severity: 'high',
      category: 'missing',
      message: 'Missing development commands',
      details: 'Add common commands (dev, build, test, lint, typecheck).',
    });
  }

  if (!coverage.architecture) {
    suggestions.push({
      severity: 'medium',
      category: 'missing',
      message: 'Missing architecture overview',
      details: 'Describe your directory structure and component organization.',
    });
  }

  if (!coverage.conventions) {
    suggestions.push({
      severity: 'medium',
      category: 'missing',
      message: 'Missing coding conventions',
      details: 'Specify naming conventions, component patterns, and style preferences.',
    });
  }

  if (!coverage.guardrails) {
    suggestions.push({
      severity: 'high',
      category: 'missing',
      message: 'Missing guardrails',
      details: 'Add explicit rules about what the AI should NOT do.',
    });
  }

  if (lineCount > 200) {
    suggestions.push({
      severity: 'medium',
      category: 'optimize',
      message: 'Context file is very long (>200 lines)',
      details: 'Consider splitting into multiple files or removing redundant information.',
    });
  }

  if (lineCount < 15) {
    suggestions.push({
      severity: 'high',
      category: 'incomplete',
      message: 'Context file is too short to be useful',
      details:
        'Aim for at least 30-50 lines covering project overview, tech stack, and conventions.',
    });
  }

  return suggestions;
}

/**
 * Detect existing context files in a project
 */
export function detectContextFiles(rootDir: string): Array<{ path: string; type: string }> {
  const files: Array<{ path: string; type: string }> = [];
  const seen = new Set<string>();

  const add = (path: string, type: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    files.push({ path, type });
  };

  const candidates = [
    { name: 'CLAUDE.md', type: 'claude-code' },
    { name: 'AGENTS.md', type: 'custom' },
    { name: '.claude/CLAUDE.md', type: 'claude-code' },
    { name: '.cursorrules', type: 'cursor' },
    { name: '.clinerules', type: 'cline' },
    { name: '.aider.conf.yml', type: 'aider' },
    { name: '.github/copilot-instructions.md', type: 'custom' },
    { name: 'CONVENTIONS.md', type: 'custom' },
  ];

  for (const candidate of candidates) {
    const fullPath = join(rootDir, candidate.name);
    try {
      if (existsSync(fullPath) && statSync(fullPath).isFile()) {
        add(fullPath, candidate.type);
      }
    } catch {
      /* unreadable — treat as absent */
    }
  }

  // `.cursor/rules/` is a directory of `.mdc` rule files, not a file itself.
  // Returning the directory made the analyzer throw EISDIR on it.
  const rulesDir = join(rootDir, '.cursor', 'rules');
  try {
    if (existsSync(rulesDir) && statSync(rulesDir).isDirectory()) {
      for (const entry of readdirSync(rulesDir)) {
        const rulePath = join(rulesDir, entry);
        if (entry.endsWith('.mdc') && statSync(rulePath).isFile()) {
          add(rulePath, 'cursor');
        }
      }
    }
  } catch {
    /* unreadable — skip */
  }

  return files;
}
