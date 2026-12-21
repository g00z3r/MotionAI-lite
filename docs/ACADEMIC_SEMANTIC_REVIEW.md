# Academic semantic review in the Training Lab

Pass 15B adds an experimental semantic interpretation alongside the production syllabus draft. Operators share the same revision-checked annotation store, source evidence and verification rules. A candidate, its reviewed revision, and external proposals remain individually visible. The Lab stores no student grades or calendar events.

## Review a document

Open **Review → Semantics** in the Lab. Choose assessments, teaching, dates and times, grading, entity mentions, relationships, completeness findings or document coverage. Click an excerpt to inspect the source and select it for editing. Expand the assessment or teaching details as needed. Use field-level evidence when different fields depend on different passages. Add a record when the interpreter missed it. Use the Relationships view to link items by their stable IDs or distinguish repeated mentions from distinct submissions.

Verify a candidate only after checking its source. Mark an audit item resolved, flexible or a false alarm if it has a different explanation. When the source supports a missing record, add it and keep the underlying audit disposition as missing from the candidate. A complete document review covers the whole source and accounts for assessments, teaching, policies and unresolved evidence. Legacy record coverage and semantic coverage are tracked independently.

A human verifies by default. Coding agents use `--mode verify` only after checking each value against the source. Two distinct verifying actors confirming the same observation yield independent validation. A conflicting edit by a different verifying actor is disputed until another reviewer confirms the updated value. Reviewers can verify or dismiss individual external proposals without changing the original candidate.

## Exchange reviews with an external model

Run the export for a document ID from **Corpus**, or use **External review** on the Semantics tab.

```sh
npm run lab -- semantic export DOC_ID --out ./review --kind grading --limit 24
npm run lab -- semantic export DOC_ID --out ./whole-review --whole
npm run lab -- semantic import responses.jsonl --actor external-ai:example
```

The CLI writes `document.json`, `response.schema.json` and `README.md`. The GUI downloads one JSON bundle containing the same three parts. A focused bundle contains surrounding rows, nearby heading and table-header cues, cross-page anchors and existing record references. Use the returned `nextOffset` for later pages. Whole-document bundles contain every stored row and are larger. Use only sources whose permissions allow sharing with an external tool. The Lab itself neither contacts a model nor uploads a bundle.

Return a JSON document, a JSON array of documents or a JSON object per line. Copy `protocol`, `docId` and `baseRev` from the bundle. One response per document may contain multiple operations. Combine focused reviews at the same revision before import, or re-export after a successful import. The importer validates every response's shape before applying any changes. An invalid source reference or a stale revision rejects that document's whole patch. Other documents can succeed and each has a separate result.

Example operation inside `ops`, using an illustrative source where row 17 contains the exact phrase below.

```json
{
  "op": "reviewSemantic",
  "id": "manual-midterm",
  "observation": {
    "state": "explicit",
    "evidence": [{"row": 17, "quote": "In-person midterm"}],
    "fact": {
      "kind": "assessment",
      "title": "Midterm",
      "type": "midterm",
      "delivery": "in-person"
    }
  }
}
```

The protocol uses zero-based source row and cell indices. The GUI displays one-based rows. A quote must appear verbatim in the supplied source row or cell. For a rejected candidate use `observation: null` with an explanatory `reason`. New items use fresh IDs such as `manual-midterm`. Use `annotate DOC_ID --patch FILE --actor agent:NAME` with `{baseRev, ops}` for scripted or coding-agent review. External imports always propose.

## Vocabulary

| Kind | Fields and interpretation |
| --- | --- |
| Assessment | A title and activity type. Composable traits cover cohort or individual work, setting, delivery, timing, flexible or fixed opportunities, optionality, grading, duration via a linked time, platform, scope, format and sequence. |
| Teaching | The activity type, audience or section, delivery, timing, location, weekdays, recurrence interval or explicit dates. Different meetings or sections can be separate teaching items. An offered section has no implication that the student enrolled in it. |
| Time | A role and subject ID. Dates and clock times are separate. Keep windows as linked opening and closing items. A time item can carry alternate dates, an academic week or a duration. |
| Grading | A structured rule apart from any individual assessment. Use weighted and point contributions, nested groups, best-of, drop-lowest and alternative schemes. Store conditional eligibility, substitution, redistribution, missed-work terms, bonus, pass/fail and thresholds with the source clause and any known affected IDs. |
| Mention | A verbatim span from a row or cell with an entity class. A mention can have links to other mentions or records. |
| Relation | Two distinct item IDs and the relationship type. Use `same-record` for repeated mentions of one obligation, `component-of` for membership, and `milestone-of` for a submission that belongs to a broader task. |
| Audit and coverage | Review an individual cue, or attest to the entire source. A count gap may describe flexible opportunities or a missing item. Individual cues and document attestations have their own verification. |

Use `explicit` for stated information and `derived` for a relationship supported by context. Use `not-provided` for an applicable value the document omits and `not-applicable` when the field has no meaning for that item. An in-person midterm usually has no release date. An online quiz may omit its opening date. `unannounced` represents an explicit intention to provide the value later. `tentative` keeps a stated provisional value. Use `ambiguous` for competing interpretations, `conflict` for incompatible source statements and `extraction-failure` for a source fact the candidate missed.

## Grading scenarios

In weighted and points rules, each member ID names a `weight-of` relationship. The link points from an assessment or nested rule to the enclosing scheme and supplies a percentage or maximum points. For best-of and drop-lowest, member IDs refer directly to equally weighted eligible assessments or rules. An alternative's members are grading scheme IDs. Use `highest` or `student-choice` only when the source specifies how to select the scheme.

Supply a complete set of hypothetical percentage scores by assessment ID. Points are maximums used to weight these percentages. The calculator rejects incomplete distributions, unresolved membership, double counting, cycles and linked unsupported conditions. It requires a selected scheme for student choice.

```sh
npm run lab -- semantic grade DOC_ID --scenario scenario.json
```

```json
{"policy":"alternative-policy","selected":"scheme-0","scores":{"assessment-0":89,"assessment-1":71}}
```

The Grading panel has the same operation. Calculation in the Lab is a scenario over review data. A student's course projection uses the existing application grade engine.

## Repeat training and measure results

**Training → Train and evaluate all tasks** runs against the selected dataset, or builds a version if none exists. A reproducible CLI run uses the same commands.

```sh
npm run lab -- dataset build
npm run lab -- train-all --semantic-only
npm run lab -- semantic evaluate --split validation
npm run lab -- reproduce assessment-type MODEL_VERSION
```

Seven semantic models share the established TF-IDF/logistic pipeline. Their tasks cover spotted entity kinds, assessment types, teaching types, grading kinds, relationship kinds, reconciliation, and completeness cue disposition. The resolved review provides the label and the original source layout supplies the features. Added records without a generated candidate count toward document evaluation and candidate coverage. They cannot silently turn into easier model examples. Unverified, disputed and ambiguous reviews do not train a model. Candidate generation remains an upstream bottleneck.

Training compares the deterministic candidate and a one-split decision tree on validation, records model performance and calibration diagnostics, and saves artifacts. Promotion and rollback use the shared Lab registry. Small tasks report insufficient verified examples and skip. Promotion stays experimental. Model scores on candidate-level tasks are insufficient for release without representative complete-document evidence.

Before collecting a new institution for a locked layout holdout, run `npm run lab -- splits reserve-institution "Institution Name"` using the exact institution label in corpus metadata. New snapshots exclude both sides of cross-split links by course, extracted instructor or template, including linked groups. Previously assigned documents retain their splits.

## Storage compatibility

Existing version 1 files open without a rewrite. The optional semantic annotation collection is materialized on the first semantic edit and logged in the existing revision history. Legacy labels, source files and interpretation versions are retained. Existing dataset ZIPs remain importable. Back up the Lab directory before changing versions if both old and new binaries need to operate on it. To recover an older version, use its corresponding backup as a separate `LAB_DIR`. Keep the current directory as the source of newer semantic reviews.

[Training Lab guide](TRAINING_LAB_GUIDE.md) · [Pass 15B results](PASS_15B_SEMANTIC_INTELLIGENCE.md)
