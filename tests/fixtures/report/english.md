---
report: 1
type: project
language: en
school: HO CHI MINH CITY UNIVERSITY OF TECHNOLOGY AND EDUCATION
faculty: FACULTY OF INFORMATION TECHNOLOGY
kind_label: Course project
course: Database Systems
title: A normalised schema for course registration
supervisor: Dr. Tran Van An
class_code: DBSY230184_02
students:
  - {name: Nguyen Minh Anh, student_id: "22110101", work: "Requirements, chapters 1 and 3", share: "50%"}
  - {name: Tran Quoc Bao, student_id: "22110102", work: "Schema design, chapter 2", share: "50%"}
place_date: "Ho Chi Minh City, December 2026"
layout: {font: Arial, size: 12, line: 1.15, top: 2.0, bottom: 2.0, left: 3.0, right: 2.0, page_number: bottom-right, header: title}
front: [summary, contents, figures, tables, assignments]
summary: "[TO ADD: abstract of about 200 words]"
references:
  codd: {text: "E. F. Codd, “A relational model of data for large shared data banks,” *Communications of the ACM*, vol. 13, no. 6, pp. 377–387, 1970."}
  elmasri: {text: "R. Elmasri and S. B. Navathe, *Fundamentals of Database Systems*, 7th ed. Pearson, 2016."}
  date: {text: "C. J. Date, *An Introduction to Database Systems*, 8th ed. Pearson, 2003."}
ai_statement: "An AI assistant drafted chapters 1 and 2.\n\nThe authors checked every statement against the sources."
---

# Introduction {-}

Course registration repeats every semester. [#flow] shows the steps a student goes through.

![Steps of a registration {#flow}](/doc/00000000-0000-0000-0000-000000000004)

# Background

## Normal forms

A relation is in third normal form when no non-key attribute depends transitively on a key [@elmasri]. The relational model itself is due to Codd [@codd], and [#forms] lists the forms used here.

Table: Normal forms used in this report {#forms}

| Normal form | Condition |
|---|---|
| 1NF | Atomic values only |
| 3NF | No transitive dependency on a key |

Bảng: Notation used for dependencies

| Symbol | Meaning |
|---|---|
| X → Y | X determines Y |

# Design

## Schema

The schema has five relations. [TO ADD: the entity–relationship diagram drawn by the team]

| Relation | Key |
|---|---|
| Student | StudentID |
| Class | ClassID |

## Results

[TO ADD]

# Conclusion {-}

The schema reaches third normal form [@elmasri].

# Appendix A. Test data

Table: Sample rows of the Student relation {#rows}

| StudentID | Name |
|---|---|
| 22110101 | Nguyen Minh Anh |

The rows in [#rows] were entered by hand.
