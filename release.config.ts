import * as fs from "node:fs";
import dedent from "dedent";

import type {
  GlobalConfig,
  GenerateNotesContext,
  PluginSpec,
  Commit,
  AnalyzeCommitsContext,
} from "semantic-release";

const COMMIT_TYPES = [
  { type: "feat", section: "Features" },
  { type: "fix", section: "Bug Fixes" },
  { type: "perf", section: "Performance Improvements" },
  { type: "revert", section: "Reverts" },
  { type: "docs", section: "Documentation", hidden: true },
  {
    type: "refactor",
    section: "Code Refactoring",
    hidden: true,
  },
  { type: "test", section: "Tests", hidden: true },
  { type: "build", section: "Build System", hidden: true },
  {
    type: "ci",
    section: "Continuous Integration",
    hidden: true,
  },
  { type: "chore", hidden: true },
  { type: "style", hidden: true },
];

const config: Partial<GlobalConfig> = {
  branches: ["main"],
  tagFormat: "v${version}",
  plugins: [
    [
      "@semantic-release/commit-analyzer",
      {
        preset: "conventionalcommits",
      },
    ],
    [
      "@semantic-release/release-notes-generator",
      {
        preset: "conventionalcommits",
        presetConfig: {
          types: [...COMMIT_TYPES],
        },
      },
    ],
    [
      "@semantic-release/changelog",
      {
        changelogFile: "CHANGELOG.md",
        changelogTitle: "# Changelog",
      },
    ],
    [
      "@semantic-release/exec",
      {
        verifyReleaseCmd:
          "bash scripts/release-version.sh ${nextRelease.version}",
      },
    ],
    [
      "@semantic-release/github",
      {
        assets: [{ path: "dist/*" }, { path: "CHANGELOG.md" }],
        successComment: false,
        failComment: false,
        releasedLabels: false,
      },
    ],
    createYAMLChangelogPlugin(),
  ],
};

interface CommitType {
  type: string;
  section: string;
  hidden?: boolean;
}
type CommitTypes = CommitType[];

interface YamlChangelogOptions {
  // Where to output the generated YAML changelog file
  outputFile?: string;

  // type of the release notes sections
  releaseType?: "stable" | "beta";

  // commit types to include in the changelog or filter out by hidden flag
  commitTypes?: CommitTypes;
}

function createYAMLChangelogPlugin(options?: YamlChangelogOptions) {
  let parsedCommits: Commit[] = [];
  const INDENT = "  ";
  const indent = (level?: number) => INDENT.repeat(Math.max(1, level ?? 1));

  options = {
    outputFile: "release.xml",
    releaseType: "stable",
    commitTypes: COMMIT_TYPES as CommitTypes,
    ...(options ?? {}),
  };

  const COMMIT_TYPE_LOOKUP = Object.fromEntries(
    options.commitTypes!.map(({ type, section, hidden }) => [
      type,
      { section, hidden },
    ]),
  );

  return {
    /**
     * Catch commits to format them in generate notes
     *
     * @param commits  {import('semantic-release').Commit[]}
     * @param releases  {import('semantic-release').Commit[]}
     * @param lastReleases {}
     *
     */
    analyzeCommits(
      _pluginConfig: Record<string, unknown>,
      context: AnalyzeCommitsContext,
    ) {
      parsedCommits = [...(context?.commits ?? [])];
    },

    /**
     * Generate notes as yaml file.
     *
     * @param _pluginConfig
     * @param context
     */
    generateNotes(
      _pluginConfig: Record<string, unknown>,
      context: GenerateNotesContext,
    ) {
      const { nextRelease } = context;

      if (!nextRelease) {
        console.debug("no next release determined -> skip");
        return;
      }

      const items = parsedCommits
        .map((c) => {
          const subject = c.subject.trim();
          if (!subject) {
            return false;
          }

          const TYPE_REGEX = /(\w+)(?:\(.[^\)]+\))?:\s*(.+)$/;
          const m = subject.match(TYPE_REGEX);
          if (!m) {
            return false;
          }

          const type = m[1];
          const message = m[2];

          const section = COMMIT_TYPE_LOOKUP[type];
          if (!section || section.hidden) {
            return false;
          }

          return { ...c, type };
        })
        .filter(Boolean);

      // Goal based on the items we create the description text. The description is split into sections by commit type, and each section lists all commits of that type.
      // Sections are created for each commit type, listing all commits of that type.
      const groupedItems = Object.groupBy(items, (item) =>
        typeof item === "object" ? item.type : "unknown",
      );

      const sections: string[] = [];
      for (const type of Object.keys(COMMIT_TYPE_LOOKUP)) {
        if (groupedItems[type]) {
          const changes = [];
          for (const item of groupedItems[type]) {
            if (!item) continue;
            console.log(JSON.stringify(item, null, 2));
            changes.push(`<li>${item.message!} </li>`);
          }

          if (changes.length > 0) {
            sections.push(
              `${indent()}<p>${COMMIT_TYPE_LOOKUP[type].section}:</p>`,
            );
            sections.push(`${indent()}<ul>`);
            sections.push(...changes.map((c) => `${indent(2)}${c}`));
            sections.push(`${indent()}</ul>`);
          }
        }
      }

      const description = sections.join("\n");
      const today = new Date().toISOString().slice(0, 10);

      const release = dedent.withOptions({ alignValues: true })`
      <release version="${nextRelease.version}" date="${today}" type="${options.releaseType}">
        <description>
        ${description}
        </description>
      </release>`;

      fs.writeFileSync(options.outputFile!, release, "utf8");
    },
  } as unknown as PluginSpec;
}

export default config;
