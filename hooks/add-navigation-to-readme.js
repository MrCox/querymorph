#!/usr/bin/env node
'use strict';

/*
 * Regenerates README.md from base.README.md, injecting a collapsible
 * table of contents and per-section "top | ..." breadcrumb navigation.
 *
 *   base.README.md  -> the file you edit (source of truth)
 *   README.md       -> generated output (do not edit by hand)
 *
 * Runs as a pre-push hook (see hooks/pre-push). Enable it once per clone:
 *   git config core.hooksPath hooks
 *
 * Adapted from MrCox/hooks:add-navigation-to-readme.js, made self-contained
 * (no external deps, points at base.README.md directly) with GitHub-accurate
 * anchor slugs -- strips every character GitHub's slugger drops (incl. '+')
 * and collapses runs of whitespace, so every generated link resolves.
 */

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(REPO_ROOT, 'base.README.md');
const OUTPUT = path.join(REPO_ROOT, 'README.md');

function addNavigation(filepath) {
  const readme = fs
    .readFileSync(filepath)
    .toString()
    .trim()
    .split(/[\n\r]/g)
   ;

  const indentation = 2;

  const tocTop = `
<details>
 <summary><b>Contents</b></summary>
 <ol>`;

  const tocBottom = `
 </ol>
 <div align="right">(<a href="#top">top</a>)</div>
 <h2></h2>
</details>
`;

  const headerRegExp = /^ *#+[^#]+ *$/;
  const altHeaderRegExp = /^=+$/;
  const altSubHeaderRegExp = /^ *-+$ */;
  const cleanHeaderRegExp = /^ *#+ */;
  const codeBlockRegExp = /^ *```[^` ]* *$/;
  const content = [];

  var lastIndentLevel
    , depth
    , codeBlock = false
    , currentSection = content
    , i = -1
    ;

  while (++i < readme.length) {
    var line = readme[i];

    if (codeBlockRegExp.test(line)) codeBlock = !codeBlock;

    if (!codeBlock) {
      if (altHeaderRegExp.test(line)) {
        line = `# ${readme[i - 1]}`;
        const section = currentSection[currentSection.length - 1];
        if (section) section.content.pop();
      } else if (altSubHeaderRegExp.test(line)) {
        line = `## ${readme[i - 1]}`;
        const section = currentSection[currentSection.length - 1];
        if (section) section.content.pop();
      }

      if (headerRegExp.test(line)) {
        const newSection = { header: line };
        if (lastIndentLevel) {
          const thisIndentLevel = indentLevel(line);

          if (thisIndentLevel > lastIndentLevel) {
            currentSection = (currentSection[currentSection.length - 1].subSection = [newSection]);
            ++depth;
          } else if (lastIndentLevel > thisIndentLevel) {
            depth = depth + thisIndentLevel - lastIndentLevel;
            (currentSection = findSection()).push(newSection);
          } else currentSection.push(newSection);

          lastIndentLevel = thisIndentLevel;
        } else if (content.length) {
          lastIndentLevel = indentLevel(line);
          currentSection[currentSection.length - 1].header = newSection.header;
          depth = 0;
        } else {
          lastIndentLevel = indentLevel(line);
          currentSection.push(newSection);
          depth = 0;
        }
      } else if (currentSection.length) {
         const subSection = currentSection[currentSection.length - 1];
         if (subSection.content) subSection.content.push(line);
         else subSection.content = [line];
      } else currentSection.push({ content: [line] });
    } else if (currentSection.length) {
       const subSection = currentSection[currentSection.length - 1];
       if (subSection.content) subSection.content.push(line);
       else subSection.content = [line];
    } else currentSection.push({ content: [line] });
  }

  const title = getCleanHeader(content[0].header);
  const titleId = getId(content[0].header);
  const description = (content[0].content || []).join('\n');

  var newReadme = `<div align="center">
 <h2 align="center">${title}</h2>
</div>

${tocTop.replace(/Contents/, 'Table of Contents')}${nestedLinks(content, indentation, false)}${tocBottom}
${description}
`;

  var breadCrumbs = `<div align="right">(<a href="#${titleId}">top</a>`;
  if (content[0].subSection) nestedContent(content[0].subSection, breadCrumbs);
  nestedContent(content.slice(1), breadCrumbs);

  return newReadme;

  function findSection() {
    var i = -1
      , array = content
      ;
    while (++i < depth) array = array[array.length - 1].subSection;
    return array;
  }

  function nestedContent(sections, crumbs) {
    var i = -1;
    while (++i < sections.length) addContent(sections[i]);


    function addContent(section) {
      const header = section.header;
      const words = (section.content || []).join('\n');

      newReadme += `\n${header}\n`;

      if (section.subSection) {
        const links = nestedLinks(section.subSection, indentation, false);
        const toc = `${tocTop}${links}${tocBottom}`;
        newReadme += `${toc}\n`;
      }

      newReadme += `${words}\n`;

      if (crumbs) newReadme += `${crumbs || ''})</div>\n<h2></h2>\n`;

      if (section.subSection) {
        const crumb = `${crumbs}${createBreadCrumb(header)}`;
        nestedContent(section.subSection, crumb);
      }
    }
  }

  function nestedLinks(sections, indent, wrapInUl = true) {
    var links = ''
      , i = -1
      ;

    if (wrapInUl) links += `\n${spaces(indent)}<ul>`;
    while (++i < sections.length) getLinkList(sections[i], indent);
    if (wrapInUl && links) links += `\n${spaces(indent)}</ul>`;

    function getLinkList(section, indent) {
      const anchorLink = createAnchorLink(section.header);
      const space = spaces(indent + indentation);
      links += `\n${space}<li>${anchorLink}</li>`;
      if (section.subSection) links += nestedLinks(section.subSection, indent + 2, true);
    }

    return links;
  }

  function getCleanHeader(header) {
    return header
      .trim()
      .replace(cleanHeaderRegExp, '')
    ;
  }

  /* Match GitHub's heading-slug algorithm (github-slugger): lowercase,
   * drop everything that is not a word char, whitespace, or hyphen
   * (so '.', '(', ')', '+', '&', ':', '/', '~', backticks, ... all go),
   * then collapse whitespace runs to single hyphens. This is what makes
   * "Embedding the C++ core" -> #embedding-the-c-core resolve. */
  function getId(header) {
    return getCleanHeader(header)
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
    ;
  }

  function createAnchorLink(header) {
    const cleanHeader = getCleanHeader(header);
    const id = getId(header);
    return `<a href="#${id}">${cleanHeader}</a>`;
  }

  function createBreadCrumb(header) {
    const cleanHeader = header
      .trim()
      .replace(cleanHeaderRegExp, '')
      .toLowerCase()
    ;

    const id = getId(header);

    return ` | <a href="#${id}">${cleanHeader}</a>`;
  }

  function spaces(indentLvl) {
    var i = -1, str = '';
    while (++i < indentLvl) str += ' ';
    return str;
  }

  function indentLevel(str) {
    return str.match(/#+/g).shift().length;
  }
}

function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`pre-push: ${path.basename(SOURCE)} not found; nothing to generate.`);
    process.exit(0);
  }

  const generated = addNavigation(SOURCE);

  let current = null;
  try { current = fs.readFileSync(OUTPUT, 'utf8'); } catch (e) { /* no README yet */ }

  if (current === generated) {
    console.log('pre-push: README.md is in sync with base.README.md.');
    process.exit(0);
  }

  fs.writeFileSync(OUTPUT, generated);
  console.error('pre-push: README.md was regenerated from base.README.md.');
  console.error('  Review it, `git add README.md`, commit, then push again.');
  console.error('  (bypass once with `git push --no-verify`)');
  process.exit(1);
}

main();
