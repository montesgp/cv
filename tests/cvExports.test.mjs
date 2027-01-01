import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { languageCodes, cvContent } from "../src/content/cv.ts";
import { cvPdfExports, cvPdfExportLanguages, cvPdfVariants, getCvPdfExports } from "../src/utils/cvExports.ts";

function extractPdfText(pdf) {
  return [...pdf.toString("latin1").matchAll(/<([0-9A-Fa-f]+)>/g)]
    .map((match) => Buffer.from(match[1], "hex").toString("latin1"))
    .join("")
    .replace(/\x97/g, "—")
    .replace(/\s+/g, " ")
    .trim();
}

function textBetween(text, start, end) {
  const startIndex = text.indexOf(start);
  assert.notEqual(startIndex, -1, `missing start marker: ${start}`);
  const endIndex = text.indexOf(end, startIndex + start.length);

  return endIndex === -1 ? text.slice(startIndex) : text.slice(startIndex, endIndex);
}

function textThrough(text, start, end) {
  const startIndex = text.indexOf(start);
  assert.notEqual(startIndex, -1, `missing start marker: ${start}`);
  const endIndex = text.indexOf(end, startIndex + start.length);

  return endIndex === -1 ? text.slice(startIndex) : text.slice(startIndex, endIndex + end.length);
}

function extractPdfTextBlocksWithFillColor(pdf) {
  const rawPdf = pdf.toString("latin1");
  const operations = /(?:\/DeviceRGB cs\s*)?([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+scn|BT([\s\S]*?)ET/g;
  const blocks = [];
  let fillColor = null;

  for (const match of rawPdf.matchAll(operations)) {
    if (match[4] === undefined) {
      fillColor = match.slice(1, 4).map(Number);
      continue;
    }

    const text = [...match[4].matchAll(/<([0-9A-Fa-f]+)>/g)]
      .map((hex) => Buffer.from(hex[1], "hex").toString("latin1"))
      .join("")
      .replace(/\x97/g, "—");

    if (text) {
      blocks.push({ text, fillColor });
    }
  }

  return blocks;
}

function findLinkRect(rawPdf, url) {
  const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const uriObject = new RegExp(`(\\d+) 0 obj\\n<<\\n/S /URI\\n/URI \\(${escapedUrl}\\)`).exec(rawPdf);
  assert.ok(uriObject, `missing URI object for ${url}`);
  const annotation = new RegExp(`/A ${uriObject[1]} 0 R[\\s\\S]*?/Rect \\[([^\\]]+)\\]`).exec(rawPdf);
  assert.ok(annotation, `missing link annotation for ${url}`);

  return annotation[1].trim().split(/\s+/).map(Number);
}

function assertColor(actual, expected, message) {
  assert.ok(actual, `${message}: missing fill color`);
  assert.equal(actual.length, expected.length, `${message}: unexpected fill color channel count`);
  actual.forEach((channel, index) => assert.ok(Math.abs(channel - expected[index]) < 1e-9, `${message}: channel ${index}`));
}

test("CV exports expose downloadable Modern and ATS PDF assets", async () => {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

  assert.deepEqual([...cvPdfVariants], ["modern", "ats"]);

  assert.deepEqual(getCvPdfExports("en").modern, {
    label: "Download Modern PDF CV",
    fileName: "patricio-montes-cv-modern-en.pdf",
    href: `${basePath}/downloads/patricio-montes-cv-modern-en.pdf`
  });
  assert.deepEqual(getCvPdfExports("en").ats, {
    label: "Download ATS PDF CV",
    fileName: "patricio-montes-cv-ats-en.pdf",
    href: `${basePath}/downloads/patricio-montes-cv-ats-en.pdf`
  });

  for (const variant of cvPdfVariants) {
    const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports("en")[variant].fileName}`, import.meta.url));

    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.match(pdf.toString("latin1"), /%%EOF\s*$/);
    assert.ok(pdf.byteLength > 1_000, `${variant} PDF should contain generated CV content`);
  }
});

test("CV exports do not use legacy unsuffixed English PDF assets", () => {
  for (const variant of cvPdfVariants) {
    const exportItem = getCvPdfExports("en")[variant];

    assert.match(exportItem.fileName, /-en\.pdf$/);
    assert.match(exportItem.href, /-en\.pdf$/);
    assert.notEqual(exportItem.fileName, `patricio-montes-cv-${variant}.pdf`);
    assert.doesNotMatch(exportItem.href, new RegExp(`/downloads/patricio-montes-cv-${variant}\\.pdf$`));
  }
});

test("generated Modern and ATS PDFs include localized Receipt Risk Detector content and clickable links", async () => {
  const receiptRiskDetector = cvContent.projects.find((project) => project.name === "Receipt Risk Detector");
  assert.ok(receiptRiskDetector, "missing Receipt Risk Detector project content");

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const rawPdf = pdf.toString("latin1");
      const pdfText = extractPdfText(pdf);

      assert.match(pdfText, /Receipt Risk Detector/);
      assert.match(pdfText, new RegExp(receiptRiskDetector.context[language].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(pdfText, new RegExp(receiptRiskDetector.description[language].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(pdfText, /https:\/\/montesgp\.github\.io\/receipt-risk-detector\//);
      assert.match(pdfText, /https:\/\/github\.com\/montesgp\/receipt-risk-detector/);
      assert.match(rawPdf, /\/URI \(https:\/\/montesgp\.github\.io\/receipt-risk-detector\//);
      assert.match(rawPdf, /\/URI \(https:\/\/github\.com\/montesgp\/receipt-risk-detector\)/);

      if (language === "en") {
        assert.match(pdfText, /Demo: https:\/\/montesgp\.github\.io\/receipt-risk-detector\//);
        assert.match(pdfText, /Source code: https:\/\/github\.com\/montesgp\/receipt-risk-detector/);
      } else {
        assert.match(pdfText, /Demo: https:\/\/montesgp\.github\.io\/receipt-risk-detector\//);
        assert.match(pdfText, /Código fuente: https:\/\/github\.com\/montesgp\/receipt-risk-detector/);
      }
    }
  }
});

test("generated project links remain blue and clickable without tinting following project content", async () => {
  const receiptRiskDetector = cvContent.projects.find((project) => project.name === "Receipt Risk Detector");
  const followingProject = cvContent.projects[cvContent.projects.indexOf(receiptRiskDetector) + 1];
  assert.ok(receiptRiskDetector);
  assert.ok(followingProject);

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const rawPdf = pdf.toString("latin1");
      const blocks = extractPdfTextBlocksWithFillColor(pdf);
      const linkColor = variant === "ats" ? [0, 0, 0.9333333333333333] : [0.1450980392156863, 0.3882352941176471, 0.9215686274509803];

      for (const url of [receiptRiskDetector.link, receiptRiskDetector.sourceLink]) {
        assert.ok(url);
        const linkBlock = blocks.find((block) => block.text.includes(url));
        assert.ok(linkBlock, `missing URL text for ${variant}/${language}: ${url}`);
        assertColor(linkBlock.fillColor, linkColor, `${variant}/${language} URL ${url}`);
        assert.match(rawPdf, new RegExp(`/URI \\(${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`));
      }

      const followingTitle = `${followingProject.name} | ${followingProject.context[language]}`;
      const followingTitleBlock = blocks.find((block) => block.text.includes(followingTitle));
      const followingDescriptionBlock = blocks.find((block) => block.text.includes(followingProject.description[language].slice(0, 40)));
      assert.ok(followingTitleBlock, `missing following title for ${variant}/${language}`);
      assert.ok(followingDescriptionBlock, `missing following description for ${variant}/${language}`);
      assert.notDeepEqual(followingTitleBlock.fillColor, linkColor, `${variant}/${language} following title must not inherit link blue`);
      assert.notDeepEqual(followingDescriptionBlock.fillColor, linkColor, `${variant}/${language} following description must not inherit link blue`);

      const demoRect = findLinkRect(rawPdf, receiptRiskDetector.link);
      const sourceRect = findLinkRect(rawPdf, receiptRiskDetector.sourceLink);
      assert.ok(demoRect[1] - sourceRect[3] >= 2.5, `${variant}/${language} Demo link must leave at least 2.5pt before Source code`);
    }
  }
});

test("generated CV exports remove education commentary and use the exact English-training copy", async () => {
  const removedCopy = [
    "Se lista sin agregar egreso ni estado actual no verificado.",
    "Listed without adding unverified graduation or current-status claims."
  ];
  const exactCopy = {
    es: "Nivel 9/16, competencia básica profesional.",
    en: "Level 9/16, basic professional competence."
  };

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      for (const removedText of removedCopy) {
        assert.doesNotMatch(pdfText, new RegExp(removedText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      }
      assert.match(pdfText, new RegExp(exactCopy[language].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.doesNotMatch(pdfText, /basic professional competence according to the CV\.|competencia profesional básica según el CV\./);
      assert.doesNotMatch(pdfText, language === "en" ? /March 2008 — Present \|/ : /Marzo 2008 — Actualidad \|/);
    }
  }
});

test("CV exports resolve localized downloadable assets by active language", async () => {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

  assert.deepEqual([...cvPdfExportLanguages], ["en", "es"]);

  assert.deepEqual(getCvPdfExports("en"), cvPdfExports.en);
  assert.deepEqual(getCvPdfExports("es").modern, {
    label: "Download Modern PDF CV",
    fileName: "patricio-montes-cv-modern-es.pdf",
    href: `${basePath}/downloads/patricio-montes-cv-modern-es.pdf`
  });
  assert.deepEqual(getCvPdfExports("es").ats, {
    label: "Download ATS PDF CV",
    fileName: "patricio-montes-cv-ats-es.pdf",
    href: `${basePath}/downloads/patricio-montes-cv-ats-es.pdf`
  });
  assert.equal("pt" in cvPdfExports, false);

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));

      assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
      assert.match(pdf.toString("latin1"), /%%EOF\s*$/);
      assert.ok(pdf.byteLength > 1_000, `${language} ${variant} PDF should contain generated CV content`);
    }
  }
});

test("CV export assets are EN/ES only with no Portuguese PDFs remaining", async () => {

  const databases = cvContent.skills.find((group) => group.name.en === "Databases");
  const platforms = cvContent.skills.find((group) => group.name.en === "Platforms");
  const siegwerk = cvContent.projects.find((project) => project.name === "Siegwerk São Paulo implementation");
  const utnRosario = cvContent.projects.find((project) => project.name === "UTN FRRO research project");
  assert.ok(databases?.items.includes("Redis"), "Databases must include Redis");
  assert.equal(platforms?.items.includes("Redis"), false);
  assert.ok(platforms?.items.includes("AWS Rekognition"));
  assert.equal(siegwerk?.context.en, "Luxsys S.R.L — June 2018");
  assert.equal(utnRosario?.context.en, "UTN FRRO — March 2012 to December 2012");

  const files = (await readdir(new URL("../public/downloads/", import.meta.url))).filter((file) =>
    /^patricio-montes-cv-(modern|ats)-.+\.pdf$/.test(file)
  );

  assert.deepEqual(files.sort(), [
    "patricio-montes-cv-ats-en.pdf",
    "patricio-montes-cv-ats-es.pdf",
    "patricio-montes-cv-modern-en.pdf",
    "patricio-montes-cv-modern-es.pdf"
  ]);
  assert.equal(files.some((file) => /-pt\.pdf$/i.test(file)), false);
});

test("generated PDF assets keep public contact privacy constraints", async () => {
  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdfText = (
        await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url))
      ).toString("latin1");

      assert.doesNotMatch(pdfText, /\bPhone\b/i);
      assert.doesNotMatch(pdfText, /\+54\s+9\s+11/i);
      assert.doesNotMatch(pdfText, /4051\s+8040/);
    }
  }
});

test("generated PDF summaries mirror the concise page summary", async () => {
  for (const language of languageCodes) {
    const expectedSummary = cvContent.locales[language].hero.subtitle;

    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      assert.match(pdfText, new RegExp(expectedSummary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      if (language === "en") {
        assert.match(pdfText, /Software Engineer with 12\+ years in the tech industry/);
        assert.match(pdfText, /Software Engineer/);
        assert.doesNotMatch(pdfText, /Software Developer with 1[02]\+/i);
        assert.doesNotMatch(pdfText, /automation/i);
      }
      if (language === "es") {
        assert.match(pdfText, /Ingeniero de Software con más de 12 años en la industria tecnológica/);
        assert.match(pdfText, /Ingeniero de Software/);
        assert.doesNotMatch(pdfText, /Desarrollador de Software con 1[02]\+/i);
        assert.doesNotMatch(pdfText, /automatización/i);
      }
    }
  }
});

test("generated PDF CVs mirror corrected page data", async () => {
  const genericMaterialFramework = ["Material", "Design"].join(" ");
  const forbiddenTools = [
    ["Post", "man"].join(""),
    ["Soap", "UI"].join(""),
    ["Obsid", "ian"].join("")
  ];
  const legacyUnitTestTool = ["J", "Unit"].join("");
  const pageText = JSON.stringify(cvContent);
  const frameworks = cvContent.skills.find((group) => group.name.en === "Frameworks");
  const sideas = cvContent.experience.find((item) => item.company === "Sideas");
  const unxItems = cvContent.experience.filter((item) => item.company === "UNX Digital / Grupo Prominente");
  const codeicusItems = cvContent.experience.filter((item) => item.company === "Codeicus");
  const luxsysItems = cvContent.experience.filter((item) => item.company === "Luxsys S.R.L");

  assert.deepEqual([...languageCodes], ["en", "es"]);
  assert.deepEqual([...cvPdfExportLanguages], ["en", "es"]);
  assert.ok(frameworks?.items.includes("Angular Material"), "Frameworks must include Angular Material");
  for (const framework of ["Next.js", "React", "Vue"]) {
    assert.ok(frameworks?.items.includes(framework), `Frameworks must include ${framework}`);
  }
  assert.equal(frameworks?.items.includes(genericMaterialFramework), false);
  assert.ok(sideas?.tech.includes("Angular Material"), "Sideas tech must keep Angular Material");
  assert.doesNotMatch(pageText, /\bPortuguese\b|\bPortugués\b|\bPortuguês\b|\bPT\b|\bpt\b/);
  assert.match(pageText, /Whimsical/);
  assert.match(pageText, /JSF/);
  assert.doesNotMatch(pageText, /Ionic/);
  assert.match(pageText, /DDD/);
  assert.match(pageText, /Gradle/);
  assert.match(pageText, /SonarQube/);
  assert.match(pageText, /\bxUnit\b/);
  assert.match(pageText, /\bDocker\b/);
  assert.doesNotMatch(pageText, new RegExp(`\\b${legacyUnitTestTool}\\b`, "i"));
  for (const forbiddenTool of forbiddenTools) {
    assert.doesNotMatch(pageText, new RegExp(`\\b${forbiddenTool}\\b`, "i"));
  }
  assert.match(pageText, /supermarket shelf survey app/i);
  assert.match(pageText, /WCF communication module/i);
  assert.match(pageText, /Codeicus/);
  assert.match(pageText, /Luxsys S\.R\.L/);
  assert.doesNotMatch(pageText, /Luxsys S\.R\.L \/ Freelance/);
  assert.deepEqual(
    unxItems.map((item) => `${item.role} | ${item.period.en}`),
    ["Sr Software Developer | September 2021 — April 2022", "Software Architect | April 2022 — November 2022"]
  );
  assert.equal(unxItems.some((item) => item.role === "Ssr .Net Developer"), false);
  assert.deepEqual(
    codeicusItems.map((item) => `${item.role} | ${item.period.en}`),
    ["Ssr .Net Developer | October 2019 — September 2021", "Sr Software Developer | December 2020 — September 2021"]
  );
  assert.deepEqual(
    luxsysItems.map((item) => `${item.role} | ${item.period.en}`),
    ["IT Developer | October 2016 — December 2018", "Technical Leader | December 2018 — October 2019"]
  );


  const databases = cvContent.skills.find((group) => group.name.en === "Databases");
  const platforms = cvContent.skills.find((group) => group.name.en === "Platforms");
  const siegwerk = cvContent.projects.find((project) => project.name === "Siegwerk São Paulo implementation");
  const utnRosario = cvContent.projects.find((project) => project.name === "UTN FRRO research project");
  assert.ok(databases?.items.includes("Redis"), "Databases must include Redis");
  assert.equal(platforms?.items.includes("Redis"), false);
  assert.ok(platforms?.items.includes("AWS Rekognition"));
  assert.equal(siegwerk?.context.en, "Luxsys S.R.L — June 2018");
  assert.equal(utnRosario?.context.en, "UTN FRRO — March 2012 to December 2012");

  const files = (await readdir(new URL("../public/downloads/", import.meta.url))).filter((file) =>
    /^patricio-montes-cv-(modern|ats)-.+\.pdf$/.test(file)
  );
  assert.equal(files.some((file) => /-pt\.pdf$/i.test(file)), false);

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      assert.doesNotMatch(pdfText, /\bPortuguese\b|\bPortugués\b|\bPortuguês\b|\bPT\b|\bpt\b/);
      assert.match(pdfText, /Whimsical/);
      assert.match(pdfText, /JSF/);
      assert.doesNotMatch(pdfText, new RegExp(genericMaterialFramework));
      assert.match(pdfText, /Frameworks: [^\n]*Angular Material/);
      assert.match(pdfText, /Frameworks: [^\n]*Next\.js, React, Vue/);
      assert.match(pdfText, /Sideas[\s\S]*Angular Material/);
      assert.match(pdfText, /Codeicus/);
      assert.match(pdfText, /Luxsys S\.R\.L/);
      assert.doesNotMatch(pdfText, /Luxsys S\.R\.L \/ Freelance/);
      assert.doesNotMatch(pdfText, /March 2020 — December 2020|Marzo 2020 — Diciembre 2020/);
      const skillStart = language === "en" ? (variant === "modern" ? "CORE SKILLS" : "SKILLS") : (variant === "modern" ? "HABILIDADES PRINCIPALES" : "HABILIDADES");
      const experienceStart = language === "en" ? (variant === "modern" ? "EXPERIENCE" : "PROFESSIONAL EXPERIENCE") : (variant === "modern" ? "EXPERIENCIA" : "EXPERIENCIA PROFESIONAL");
      const skillsText = textBetween(
        pdfText,
        skillStart,
        experienceStart
      );
      assert.doesNotMatch(skillsText, /Platforms: [\s\S]*Redis|Plataformas: [\s\S]*Redis/);
      assert.match(skillsText, /Databases: [\s\S]*Redis|Bases de datos: [\s\S]*Redis/);
      assert.match(pdfText, /Siegwerk São Paulo implementation \| Luxsys S\.R\.L — June 2018|Siegwerk São Paulo implementation \| Luxsys S\.R\.L — Junio 2018/);
      assert.match(pdfText, /UTN FRRO research project \| UTN FRRO — March 2012 to December 2012|UTN FRRO research project \| UTN FRRO — Marzo 2012 a Diciembre 2012/);
      const unxText = textBetween(pdfText, "UNX Digital / Grupo Prominente", "Codeicus");
      const codeicusText = textBetween(pdfText, "Codeicus", "Luxsys S.R.L");
      const luxsysText = textBetween(pdfText, "Luxsys S.R.L", variant === "modern" ? "SELECTED PROJECTS" : "PROJECTS");

      assert.doesNotMatch(unxText, /Ssr \.Net Developer/);
      assert.doesNotMatch(pdfText, /Sr Software Architect/);
      assert.match(unxText, /Software Architect[\s\S]*Sr Software Developer/, "UNX PDF group must show final role before earlier role");
      assert.match(codeicusText, /Sr Software Developer[\s\S]*Ssr \.Net Developer/, "Codeicus PDF group must show final role before earlier role");
      assert.match(luxsysText, /Technical Leader[\s\S]*IT Developer/, "Luxsys PDF group must show final role before earlier role");
      assert.match(pdfText, /Sr Software Developer/);
      assert.match(pdfText, /Technical Leader/);
      assert.match(pdfText, /IT Developer/);
      assert.doesNotMatch(pdfText, /Ionic/);
      assert.match(pdfText, /DDD/);
      assert.match(pdfText, /Gradle/);
      assert.match(pdfText, /SonarQube/);
      assert.match(pdfText, /\bxUnit\b/);
      assert.match(skillsText, /Platforms: [\s\S]*AWS Rekognition|Plataformas: [\s\S]*AWS Rekognition/);
      assert.match(skillsText, /Platforms: [\s\S]*Docker|Plataformas: [\s\S]*Docker/);
      assert.match(pdfText, /https:\/\/github\.com\/montesgp/);
      assert.doesNotMatch(pdfText, /automation|automatización/i);
      assert.doesNotMatch(pdfText, new RegExp(`\\b${legacyUnitTestTool}\\b`, "i"));
      for (const forbiddenTool of forbiddenTools) {
        assert.doesNotMatch(pdfText, new RegExp(`\\b${forbiddenTool}\\b`, "i"));
      }
      assert.match(pdfText, /supermarket shelf survey app|app de relevamiento de góndolas/i);
      assert.match(pdfText, /WCF communication module|módulo de comunicación WCF/i);
      if (language === "en") {
        assert.match(pdfText, /router for balanced LLM distribution/);
      } else {
        assert.match(pdfText, /router para distribución balanceada de LLMs/);
      }
    }
  }
});

test("generated Modern and ATS PDFs include references for every public employment experience", async () => {
  const employment = cvContent.experience.filter((item) => item.company !== "Freelance");
  assert.equal(employment.length, cvContent.experience.length - 2);
  assert.ok(employment.some((item) => item.company === "ECIC Systems"), "ECIC Systems must be a public employment experience");

  for (const item of employment) {
    assert.ok(item.reference, `${item.company} ${item.role} is missing a reference person`);
    assert.match(item.reference.name.trim(), /\S/, `${item.company} ${item.role} reference name cannot be blank`);
    assert.match(item.reference.role.trim(), /\S/, `${item.company} ${item.role} reference role/title cannot be blank`);
    assert.match(item.reference.phone.trim(), /\d/, `${item.company} ${item.role} reference phone must include digits`);
  }

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      for (const item of employment) {
        const experienceText = textThrough(pdfText, item.company, item.reference.phone);

        assert.match(experienceText, new RegExp(item.role.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
        assert.match(experienceText, new RegExp(item.reference.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
        assert.match(experienceText, new RegExp(item.reference.role.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
        assert.match(experienceText, new RegExp(item.reference.phone.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      }
    }
  }
});

test("generated Modern and ATS PDFs preserve the requested Luxsys role-specific technologies", async () => {
  const luxsysItems = cvContent.experience.filter((item) => item.company === "Luxsys S.R.L");
  const itDeveloper = luxsysItems.find((item) => item.role === "IT Developer");
  const technicalLeader = luxsysItems.find((item) => item.role === "Technical Leader");

  assert.equal(luxsysItems.length, 2);
  assert.ok(itDeveloper);
  assert.ok(technicalLeader);
  assert.deepEqual(itDeveloper.tech, ["BPM", "REST APIs", "SQL Server", "Softland", ".NET C#", ".NET Framework 4.5"]);
  assert.deepEqual(technicalLeader.tech, ["BPM", "Technical leadership", "Estimation", "Project follow-up", "C#"]);

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);
      const luxsysText = textBetween(pdfText, "Luxsys S.R.L", variant === "modern" ? "SELECTED PROJECTS" : "PROJECTS");

      for (const role of ["Technical Leader", "IT Developer"]) {
        const roleText = textBetween(luxsysText, role, role === "Technical Leader" ? "IT Developer" : "SELECTED PROJECTS");

        if (role === "IT Developer") {
          assert.match(roleText, /SQL Server/);
          assert.match(roleText, /\.NET C#/);
          assert.match(roleText, /\.NET Framework 4\.5/);
          assert.doesNotMatch(roleText, /Technologies: [^\n]*Bejerman|Tecnologías: [^\n]*Bejerman/);
          continue;
        }

        assert.match(roleText, /C#/);
        assert.doesNotMatch(roleText, /\.NET Framework 4\.5/);
      }
    }
  }
});

test("web content and generated CVs use Microsoft Azure terminology", async () => {
  const urbetrack = cvContent.experience.find((item) => item.company === "Urbetrack");
  const sideas = cvContent.experience.find((item) => item.company === "Sideas");
  const platforms = cvContent.skills.find((group) => group.name.en === "Platforms");
  const webContent = JSON.stringify(cvContent);

  assert.ok(urbetrack?.tech.includes("Microsoft Azure"));
  assert.ok(sideas?.tech.includes("Microsoft Azure"));
  assert.equal(sideas?.tech.includes("Azure"), false);
  assert.ok(platforms?.items.includes("Microsoft Azure"));
  assert.doesNotMatch(webContent, /Azure Platform/);

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      assert.match(pdfText, /Microsoft Azure/);
      assert.doesNotMatch(pdfText, /Azure Platform/);
    }
  }
});

test("generated CVs include CI/CD for Urbetrack, Sideas, and Codeicus roles", async () => {
  const companies = ["Urbetrack", "Sideas", "Codeicus"];

  for (const company of companies) {
    const roles = cvContent.experience.filter((item) => item.company === company);
    assert.ok(roles.length > 0, `${company} roles must be present`);
    assert.ok(roles.every((item) => item.tech.includes("CI/CD")), `${company} roles must include CI/CD`);
  }

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      for (const company of companies) {
        assert.match(pdfText, new RegExp(`${company}[\\s\\S]*CI/CD`));
      }
    }
  }
});

test("root standard local PDF includes references and updated Luxsys technologies", async () => {
  const pdf = await readFile(new URL("../CV-Montes-Patricio-Reducido.pdf", import.meta.url));
  const pdfText = extractPdfText(pdf);

  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.match(pdf.toString("latin1"), /%%EOF\s*$/);

  for (const expectedText of [
    "Enrique Candia",
    "Mariano Filipoff",
    "Adrian Gonzales",
    "Ricardo Ángel Siciliano",
    "Emanuel Gutierrez",
    "(011) 6244-0404",
    "(011) 6533-1716",
    "(351) 304-7426",
    "(221) 314-3602",
    "(011) 3684-2464"
  ]) {
    assert.match(pdfText, new RegExp(expectedText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }

  assert.match(pdfText, /Luxsys S\.R\.L/);

  const technicalLeaderText = textBetween(pdfText, "Technical Leader", "IT Developer");
  const itDeveloperText = textBetween(pdfText, "IT Developer", "PROJECTS");

  assert.match(technicalLeaderText, /C#/);
  assert.doesNotMatch(technicalLeaderText, /\.NET Framework 4\.5/);
  assert.match(itDeveloperText, /SQL Server/);
  assert.match(itDeveloperText, /\.NET C#/);
  assert.match(itDeveloperText, /\.NET Framework 4\.5/);
  assert.doesNotMatch(itDeveloperText, /Tecnologías: [^\n]*Bejerman/);
});

test("generated Modern and ATS PDFs include the freelance stage without a reference and each product stack", async () => {
  const freelance = cvContent.experience.find((item) => item.company === "Freelance");
  assert.ok(freelance, "missing freelance experience");
  const technologiesLabel = { en: "Technologies", es: "Tecnologías" };
  const referenceLabel = { en: "Reference", es: "Referencia" };

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      assert.match(pdfText, /Full Stack Software Engineer/);
      assert.match(pdfText, new RegExp(freelance.period[language]));
      const freelanceBlock = textBetween(pdfText, "Full Stack Software Engineer", "Sr .Net Developer");
      assert.doesNotMatch(freelanceBlock, new RegExp(`${referenceLabel[language]}:`), `${variant}/${language} freelance must not print a reference`);

      assert.doesNotMatch(textBetween(pdfText, "Vaca Verde | ", "Taller MotoGarage | "), /real[- ]time|tiempo real/i);
      const productPageLabel = language === "en" ? "Visit product page" : "Ver página del producto";
      for (const url of ["https://montesgp.github.io/orbitbar/", "https://montesgp.github.io/mini-browser/"]) {
        assert.ok(pdfText.includes(`${productPageLabel}: ${url}`), `${variant}/${language} must label ${url} as product page`);
      }

      for (const project of cvContent.projects.filter((item) => "tech" in item)) {
        assert.match(pdfText, new RegExp(`${project.name} \\| `), `${variant}/${language} missing ${project.name}`);
        const projectBlock = textBetween(pdfText, `${project.name} | `, " | ");
        assert.ok(
          projectBlock.includes(`${technologiesLabel[language]}: ${project.tech.join(variant === "ats" ? ", " : " · ")}`),
          `${variant}/${language} ${project.name} must print its stack`
        );
      }
    }
  }
});

test("generated Modern and ATS PDFs include the ECIC Systems and early freelance web designer roles", async () => {
  const webDesigner = cvContent.experience.find((item) => item.role === "Web Designer");
  assert.ok(webDesigner, "missing Web Designer role");

  for (const language of cvPdfExportLanguages) {
    for (const variant of cvPdfVariants) {
      const pdf = await readFile(new URL(`../public/downloads/${getCvPdfExports(language)[variant].fileName}`, import.meta.url));
      const pdfText = extractPdfText(pdf);

      assert.match(pdfText, /ECIC Systems[\s\S]*Technical Support[\s\S]*Cardinali, Ezequiel[\s\S]*\(341\) 2021075/);
      const webDesignerText = textBetween(pdfText, "Web Designer", variant === "modern" ? (language === "en" ? "SELECTED PROJECTS" : "PROYECTOS") : (language === "en" ? "PROJECTS" : "PROYECTOS"));
      assert.match(webDesignerText, new RegExp(webDesigner.period[language]));
      assert.match(webDesignerText, /WordPress/);
      assert.match(webDesignerText, /Hostinger/);
      assert.doesNotMatch(webDesignerText, /Reference:|Referencia:/, `${variant}/${language} web designer must not print a reference`);
      assert.match(pdfText, language === "en" ? /12\+ years in the tech industry/ : /más de 12 años en la industria tecnológica/);
      assert.doesNotMatch(pdfText, /10\+/);
    }
  }
});
