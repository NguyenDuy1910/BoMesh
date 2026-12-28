# Good and bad questions

Each pair shows one rule of `question-rules.md` at work. The passages are
short on purpose; a real question names the passage it rests on.

## 1. Distractors of the same type and length (Vietnamese)

Passage: "Khóa chính (primary key) là một hoặc nhiều cột xác định duy nhất
mỗi dòng của bảng và không được chứa giá trị rỗng."

Bad: the correct option is the only long, precise one; the others are of
another type and absurd.

```text
Khóa chính trong một bảng là gì?
A. Một hoặc nhiều cột xác định duy nhất mỗi dòng và không được rỗng
B. Một bảng
C. Màu của bảng
D. Câu lệnh SQL
```

Good: four column rules of similar length; each wrong one is a real confusion.

```text
Khóa chính trong một bảng là gì?
A. Cột hoặc tập cột xác định duy nhất mỗi dòng, không được rỗng
B. Cột tham chiếu đến khóa của một bảng khác, được phép rỗng
C. Cột được tạo chỉ mục để tăng tốc truy vấn, được phép trùng
D. Cột có giá trị mặc định khi thêm dòng mới, được phép trùng
```

## 2. No option that points at other options (Vietnamese)

Bad: after shuffling, "các đáp án trên" may be the first option, and "cả A
và B" names letters that no longer hold those answers.

```text
Dạng chuẩn 1NF yêu cầu gì?
A. Mỗi ô chứa một giá trị nguyên tố
B. Không có nhóm lặp trong một dòng
C. Cả A và B
D. Tất cả các đáp án trên
```

Good: one requirement per option; the two true statements become one option.

```text
Dạng chuẩn 1NF yêu cầu gì?
A. Mỗi ô chứa một giá trị nguyên tố, không có nhóm lặp
B. Không thuộc tính nào phụ thuộc bắc cầu vào khóa
C. Mọi thuộc tính phụ thuộc vào toàn bộ khóa chính
D. Mọi bảng đều có ít nhất một khóa ngoại
```

## 3. An explanation that names the content, not the letter (English)

Passage: "Staff book economy class for every flight shorter than eight hours."

Bad: "B is correct because the other options are more expensive."
(After shuffling, B may be "First".)

Good: "Economy class is required for every flight shorter than eight hours,
and a five-hour flight is shorter."

## 4. Grounded in the passage, not in general knowledge (English)

Passage: "Hotel nights are capped at 120 dollars in every city; the manager
approves exceptions."

Bad: "What is the average hotel price in Hanoi?" (no passage states it).

Good: "Who may approve a hotel night above the cap?" — The manager / Human
resources / The finance office / The traveller's team lead.

## 5. Grammar that does not give the answer away (English)

Bad: "An ___ ensures each row of a table is unique." — A. index /
B. primary key / C. foreign key / D. view. ("An" fits only "index", which is
wrong, so the stem misleads.)

Good: "Which constraint ensures each row of a table is unique?" — Primary key
/ Foreign key / Index / Default value.

## 6. Language: the request's, with the terms of the source (Vietnamese request, English document)

Passage: "Third normal form removes transitive dependencies on the key."

Bad: the quiz answers a Vietnamese request in English, or translates the
term away ("phụ thuộc gián tiếp nào đó").

Good:

```text
Dạng chuẩn 3NF loại bỏ loại phụ thuộc nào?
A. Phụ thuộc bắc cầu (transitive dependency) vào khóa
B. Phụ thuộc một phần vào khóa chính
C. Phụ thuộc đa trị giữa các thuộc tính
D. Phụ thuộc của khóa ngoại vào khóa chính
```

## 7. One fact at the three levels (Vietnamese)

Passage: "Sinh viên được đăng ký tối đa 28 tín chỉ mỗi học kỳ; sinh viên có
điểm trung bình dưới 2,0 chỉ được đăng ký tối đa 14 tín chỉ."

- Easy (quick check): "Mỗi học kỳ sinh viên được đăng ký tối đa bao nhiêu tín
  chỉ?" — 28 / 14 / 24 / 32. Explanation: one sentence quoting the limit.
- Balanced (mock exam): "Sinh viên có điểm trung bình 1,8 được đăng ký tối đa
  bao nhiêu tín chỉ?" — 14 / 28 / 18 / 20. Explanation: which rule applies.
- Hard (go deeper): "An có điểm trung bình 1,9 và muốn học 3 môn 4 tín chỉ cùng
  2 môn 3 tín chỉ trong học kỳ tới. An cần bỏ bớt ít nhất bao nhiêu tín chỉ?" —
  4 / 0 / 2 / 6. Explanation: the limit of 14, the 18 credits planned, the
  difference, and why 0 (the 28-credit limit) is the tempting wrong answer.
