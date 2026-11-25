'use strict';

// Conventional commits, 1-2 non-empty lines in total, and no AI attribution or
// Co-Authored-By trailers.
const FORBIDDEN_TRAILERS = [
  /^\s*co-authored-by\s*:/im,
  /^\s*(?:generated|assisted)[- ]by\s*:/im,
  /generated with\b.*\b(?:claude|chatgpt|gpt|copilot|codex|openai|anthropic|ai)\b/i,
  /\bclaude code\b/i,
];

const plugin = {
  rules: {
    'keyloop-message-lines': (parsed) => {
      const lines = (parsed.raw ?? '').split('\n').filter((line) => line.trim() !== '');
      return [
        lines.length >= 1 && lines.length <= 2,
        `message must be 1-2 non-empty lines, found ${lines.length}`,
      ];
    },
    'keyloop-no-ai-trailer': (parsed) => {
      const hit = FORBIDDEN_TRAILERS.find((pattern) => pattern.test(parsed.raw ?? ''));
      return [
        hit === undefined,
        'message must not carry a Co-Authored-By or AI attribution trailer',
      ];
    },
  },
};

module.exports = {
  extends: ['@commitlint/config-conventional'],
  plugins: [plugin],
  rules: {
    'header-max-length': [2, 'always', 100],
    'body-leading-blank': [0],
    'body-max-line-length': [0],
    'footer-leading-blank': [0],
    'keyloop-message-lines': [2, 'always'],
    'keyloop-no-ai-trailer': [2, 'always'],
  },
};
