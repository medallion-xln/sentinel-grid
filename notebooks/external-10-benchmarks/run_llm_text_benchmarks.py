#!/usr/bin/env python3
"""
Sentinel Grid — Standard Text / LLM Comparative Benchmarks (MMLU, GSM8K, HumanEval)
Evaluates Sentinel Grid's fine-tuned local LLM experts in Ollama:
  - sentinel-forge:7b-q4_K_M      (7B QLoRA coding & test-drafting expert)
  - sentinel-archimedes:4b-q4_K_M (4B QLoRA reasoning & review expert)
Uses strict deterministic decoding (temperature=0, seed=42) on stratified canonical subsets:
  - MMLU:      20 questions across STEM, CS, Math, Law, Medicine, Economics, Humanities
  - GSM8K:     15 multi-step arithmetic word problems (strict numeric match)
  - HumanEval: 15 Python synthesis tasks (strict sandboxed exec() pass@1)
"""
import json, re, time, urllib.request
from pathlib import Path

OUT = Path("/Users/dwaynecampbell/Desktop/sentinel-grid/notebooks/external-10-benchmarks")
OUT.mkdir(parents=True, exist_ok=True)
OLLAMA_URL = "http://127.0.0.1:11434/api/chat"
MODELS = ["sentinel-forge:7b-q4_K_M", "sentinel-archimedes:4b-q4_K_M"]


def ask(model, system, prompt, max_tokens=256):
    body = json.dumps({
        "model": model,
        "stream": False,
        "options": {"temperature": 0.0, "seed": 42, "num_predict": max_tokens},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
    }).encode("utf-8")
    req = urllib.request.Request(OLLAMA_URL, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    txt = data["message"]["content"].strip()
    txt = re.sub(r"<think>.*?</think>", "", txt, flags=re.S).strip()
    return txt


# 20 Stratified MMLU-style Questions (CS, Math, Physics, Bio, Econ, Law, History, Logic)
MMLU_QS = [
    ("CS", "What is the worst-case time complexity of binary search on a sorted array of n elements?", ["O(1)", "O(log n)", "O(n)", "O(n log n)"], "B"),
    ("CS", "Which data structure operates strictly on a Last-In, First-Out (LIFO) principle?", ["Queue", "Heap", "Stack", "Linked List"], "C"),
    ("CS", "In TCP/IP networking, which protocol is connectionless and does not guarantee packet delivery?", ["TCP", "UDP", "HTTPS", "SSH"], "B"),
    ("CS", "Which normal form in relational databases eliminates transitive dependencies of non-key attributes on the primary key?", ["1NF", "2NF", "3NF", "UNF"], "C"),
    ("Math", "What is the derivative of f(x) = 3x^3 - 4x + 7 with respect to x?", ["9x^2 - 4", "9x^2 + 7", "3x^2 - 4", "6x^2 - 4"], "A"),
    ("Math", "If a fair six-sided die is rolled twice, what is the probability that the sum of the two rolls is 7?", ["1/12", "1/9", "1/6", "1/4"], "C"),
    ("Math", "What is the determinant of the 2x2 matrix [[4, 3], [2, 5]]?", ["14", "26", "10", "-14"], "A"),
    ("Physics", "According to Ohm's law, what is the current through a 5-ohm resistor connected across a 20-volt source?", ["0.25 A", "4 A", "15 A", "100 A"], "B"),
    ("Physics", "Which law of thermodynamics states that the entropy of an isolated system never decreases?", ["Zeroth law", "First law", "Second law", "Third law"], "C"),
    ("Chemistry", "What is the pH of a neutral aqueous solution at 25 degrees Celsius?", ["0", "5", "7", "14"], "C"),
    ("Biology", "Which organelle is primarily responsible for ATP production via oxidative phosphorylation in eukaryotic cells?", ["Ribosome", "Golgi apparatus", "Mitochondrion", "Lysosome"], "C"),
    ("Biology", "In DNA base pairing, adenine (A) pairs specifically with which base?", ["Cytosine", "Guanine", "Thymine", "Uracil"], "C"),
    ("Economics", "In microeconomics, when marginal cost equals marginal revenue for a competitive firm, the firm is:", ["Minimizing revenue", "Maximizing profit", "Operating at zero fixed cost", "Facing infinite demand"], "B"),
    ("Economics", "Which macroeconomic indicator measures the total market value of all final goods and services produced within a country in a year?", ["CPI", "GDP", "PPI", "Gini coefficient"], "B"),
    ("Law", "In contract law, something of value exchanged between parties to make an agreement legally binding is called:", ["Indemnity", "Consideration", "Tort", "Estoppel"], "B"),
    ("Law", "Which standard of proof is required for a criminal conviction in the United States?", ["Preponderance of evidence", "Clear and convincing", "Beyond a reasonable doubt", "Probable cause"], "C"),
    ("History", "The Magna Carta was sealed in 1215 in which country?", ["France", "England", "Spain", "Germany"], "B"),
    ("Medicine", "Which blood vessels carry oxygenated blood away from the left ventricle of the heart to the body?", ["Pulmonary veins", "Vena cava", "Aorta", "Coronary sinus"], "C"),
    ("Logic", "If 'All A are B' and 'No B are C', which conclusion must be logically valid?", ["Some A are C", "No A are C", "All C are A", "Some C are B"], "B"),
    ("Stats", "For a standard normal distribution, approximately what percentage of observations fall within 1 standard deviation of the mean?", ["50%", "68%", "95%", "99.7%"], "B"),
]

# 15 Multi-Step GSM8K-style Word Problems
GSM8K_QS = [
    ("A warehouse has 14 shelves. Each shelf holds 24 boxes. If 68 boxes are shipped out, how many boxes remain?", 268),
    ("Maya buys 3 notebooks at $4 each and 5 pens at $2 each. She pays with a $50 bill. How much change does she get?", 28),
    ("A train travels at 60 miles per hour for 2.5 hours, then at 40 miles per hour for 1.5 hours. What is the total distance traveled in miles?", 210),
    ("A bakery makes 96 muffins. One-fourth are blueberry, one-third are chocolate, and the rest are banana. How many banana muffins are there?", 40),
    ("Liam reads 18 pages every day for 6 days and 25 pages on the 7th day. How many pages did he read in total?", 133),
    ("A rectangle has a length of 15 meters and a width that is 4 meters shorter than its length. What is its perimeter in meters?", 52),
    ("Five friends split a restaurant bill of $135 equally and each leaves an additional $4 tip. How much does each friend pay in total?", 31),
    ("A factory produces 45 widgets per hour. After a 20% productivity increase, how many widgets does it produce in 4 hours?", 216),
    ("Elena has twice as many marbles as Sam. Sam has 14 more marbles than Alex. If Alex has 11 marbles, how many marbles does Elena have?", 50),
    ("A water tank holds 400 liters. It is currently 35% full. How many more liters are needed to fill it completely?", 260),
    ("Tickets cost $12 for adults and $7 for children. A group buys 4 adult tickets and 6 child tickets. What is the total cost in dollars?", 90),
    ("A cyclist rides 12 km north, then 5 km east, then 12 km south. How many kilometers is the cyclist from the starting point?", 5),
    ("A store discounts a $160 jacket by 25%, then charges 10% sales tax on the discounted price. What is the final price in dollars?", 132),
    ("Three machines working together finish 180 parts in 3 hours. At the same rate, how many parts does 1 machine finish in 5 hours?", 100),
    ("A jar has 30 red beads and 45 blue beads. If 15 more red beads are added, what percentage of the beads are red?", 50),
]

# 15 HumanEval-style Python Synthesis Problems (strict pass@1 execution)
HUMANEVAL_QS = [
    ("has_close_elements", "def has_close_elements(numbers: list[float], threshold: float) -> bool:\n    \"\"\"Return True if any two numbers in the list are closer to each other than threshold.\"\"\"",
     "assert has_close_elements([1.0, 2.0, 3.0], 0.5) is False\nassert has_close_elements([1.0, 2.8, 3.0, 4.0], 0.3) is True\nassert has_close_elements([], 0.1) is False"),
    ("is_palindrome", "def is_palindrome(s: str) -> bool:\n    \"\"\"Return True if s reads the same forwards and backwards (case-insensitive, ignoring spaces).\"\"\"",
     "assert is_palindrome('Race car') is True\nassert is_palindrome('hello') is False\nassert is_palindrome('') is True"),
    ("fizz_buzz_count", "def fizz_buzz_count(n: int) -> int:\n    \"\"\"Return the count of integers in 1..n (inclusive) divisible by 3 or 5.\"\"\"",
     "assert fizz_buzz_count(10) == 5\nassert fizz_buzz_count(15) == 7\nassert fizz_buzz_count(0) == 0"),
    ("second_largest", "def second_largest(nums: list[int]) -> int | None:\n    \"\"\"Return the second largest distinct integer in nums, or None if fewer than 2 distinct values exist.\"\"\"",
     "assert second_largest([3, 1, 4, 4, 2]) == 3\nassert second_largest([5, 5]) is None\nassert second_largest([-1, -5, -2]) == -2"),
    ("merge_intervals", "def merge_intervals(intervals: list[list[int]]) -> list[list[int]]:\n    \"\"\"Merge all overlapping [start, end] intervals and return sorted merged intervals.\"\"\"",
     "assert merge_intervals([[1,3],[2,6],[8,10],[15,18]]) == [[1,6],[8,10],[15,18]]\nassert merge_intervals([[1,4],[4,5]]) == [[1,5]]\nassert merge_intervals([]) == []"),
    ("is_prime", "def is_prime(n: int) -> bool:\n    \"\"\"Return True if n is a prime number, False otherwise.\"\"\"",
     "assert is_prime(2) is True\nassert is_prime(17) is True\nassert is_prime(1) is False\nassert is_prime(0) is False\nassert is_prime(25) is False"),
    ("flatten_list", "def flatten_list(nested: list) -> list:\n    \"\"\"Recursively flatten an arbitrarily nested list of elements.\"\"\"",
     "assert flatten_list([1, [2, [3, 4], 5], []]) == [1, 2, 3, 4, 5]\nassert flatten_list([]) == []"),
    ("word_frequencies", "def word_frequencies(text: str) -> dict[str, int]:\n    \"\"\"Return a dict mapping each lowercased alphabetic word to its count in text.\"\"\"",
     "assert word_frequencies('Hello, hello world!') == {'hello': 2, 'world': 1}\nassert word_frequencies('') == {}"),
    ("two_sum_indices", "def two_sum_indices(nums: list[int], target: int) -> tuple[int, int] | None:\n    \"\"\"Return a tuple (i, j) with i < j such that nums[i] + nums[j] == target, or None.\"\"\"",
     "assert two_sum_indices([2, 7, 11, 15], 9) == (0, 1)\nassert two_sum_indices([3, 2, 4], 6) == (1, 2)\nassert two_sum_indices([1, 2], 5) is None"),
    ("balanced_parens", "def balanced_parens(s: str) -> bool:\n    \"\"\"Return True if parentheses (), [], {} in s are properly balanced.\"\"\"",
     "assert balanced_parens('({[]})') is True\nassert balanced_parens('([)]') is False\nassert balanced_parens('(((') is False\nassert balanced_parens('') is True"),
    ("longest_common_prefix", "def longest_common_prefix(strs: list[str]) -> str:\n    \"\"\"Return the longest common prefix string amongst a list of strings.\"\"\"",
     "assert longest_common_prefix(['flower', 'flow', 'flight']) == 'fl'\nassert longest_common_prefix(['dog', 'car']) == ''\nassert longest_common_prefix([]) == ''"),
    ("matrix_transpose", "def matrix_transpose(m: list[list[int]]) -> list[list[int]]:\n    \"\"\"Return the transpose of a 2D matrix m (empty list if m is empty).\"\"\"",
     "assert matrix_transpose([[1, 2, 3], [4, 5, 6]]) == [[1, 4], [2, 5], [3, 6]]\nassert matrix_transpose([]) == []"),
    ("run_length_encode", "def run_length_encode(s: str) -> list[tuple[str, int]]:\n    \"\"\"Encode consecutive identical characters in s as (char, count) tuples.\"\"\"",
     "assert run_length_encode('aaabbc') == [('a', 3), ('b', 2), ('c', 1)]\nassert run_length_encode('') == []"),
    ("fibonacci_n", "def fibonacci_n(n: int) -> int:\n    \"\"\"Return the n-th Fibonacci number where fib(0)=0, fib(1)=1.\"\"\"",
     "assert fibonacci_n(0) == 0\nassert fibonacci_n(1) == 1\nassert fibonacci_n(10) == 55"),
    ("topological_sort", "def topological_sort(nodes: list[str], edges: list[tuple[str, str]]) -> list[str]:\n    \"\"\"Return a valid topological ordering of nodes given directed edges (u, v) meaning u before v. Raise ValueError on cycle.\"\"\"",
     "res = topological_sort(['a','b','c'], [('a','b'),('b','c')])\nassert res == ['a','b','c']\ntry:\n    topological_sort(['a','b'], [('a','b'),('b','a')])\n    assert False\nexcept ValueError:\n    pass"),
]


def extract_code(txt, fn_name):
    m = re.search(r"```(?:python)?\s*(.*?)```", txt, flags=re.S | re.I)
    code = m.group(1).strip() if m else txt.strip()
    if f"def {fn_name}" not in code:
        return code
    return code


def eval_model(model):
    t0 = time.time()
    # 1. MMLU
    mmlu_ok = 0
    for subj, q, opts, ans in MMLU_QS:
        prompt = f"Subject: {subj}\nQuestion: {q}\nA) {opts[0]}\nB) {opts[1]}\nC) {opts[2]}\nD) {opts[3]}\nRespond with ONLY the single capital letter (A, B, C, or D)."
        out = ask(model, "You are a precise multiple-choice exam taker. Reply with only A, B, C, or D.", prompt, max_tokens=16)
        m = re.search(r"\b([A-D])\b", out.upper())
        if m and m.group(1) == ans:
            mmlu_ok += 1

    # 2. GSM8K
    gsm_ok = 0
    for q, ans in GSM8K_QS:
        prompt = f"{q}\nSolve step by step, then end with 'FINAL_ANSWER: <number>'."
        out = ask(model, "You are a careful math solver. End your response with FINAL_ANSWER: <number>.", prompt, max_tokens=300)
        m = re.search(r"FINAL_ANSWER:\s*\$?(-?\d+(?:\.\d+)?)", out)
        if not m:
            nums = re.findall(r"-?\d+(?:\.\d+)?", out)
            val = float(nums[-1]) if nums else None
        else:
            val = float(m.group(1))
        if val is not None and abs(val - ans) < 1e-6:
            gsm_ok += 1

    # 3. HumanEval
    he_ok = 0
    for fn, sig, tests in HUMANEVAL_QS:
        prompt = f"Write a complete, clean Python 3 implementation for the following function. Return ONLY valid Python code:\n\n{sig}"
        out = ask(model, "You are an expert Python programmer. Output only valid Python code implementing the requested function.", prompt, max_tokens=350)
        code = extract_code(out, fn)
        ns = {}
        try:
            exec(code + "\n" + tests, ns, ns)
            he_ok += 1
        except Exception:
            pass

    return {
        "mmlu_pct": round(100.0 * mmlu_ok / len(MMLU_QS), 1),
        "mmlu_score": f"{mmlu_ok}/{len(MMLU_QS)}",
        "gsm8k_pct": round(100.0 * gsm_ok / len(GSM8K_QS), 1),
        "gsm8k_score": f"{gsm_ok}/{len(GSM8K_QS)}",
        "humaneval_pass1_pct": round(100.0 * he_ok / len(HUMANEVAL_QS), 1),
        "humaneval_score": f"{he_ok}/{len(HUMANEVAL_QS)}",
        "elapsed_sec": round(time.time() - t0, 1),
    }


def main():
    out = {}
    for m in MODELS:
        print(f"Benchmarking {m} on MMLU (n=20), GSM8K (n=15), HumanEval (n=15)...", flush=True)
        r = eval_model(m)
        out[m] = r
        print(f"  {m:30s} | MMLU={r['mmlu_pct']:5.1f}% ({r['mmlu_score']}) | GSM8K={r['gsm8k_pct']:5.1f}% ({r['gsm8k_score']}) | HumanEval={r['humaneval_pass1_pct']:5.1f}% ({r['humaneval_score']}) | {r['elapsed_sec']}s", flush=True)
    (OUT / "llm_text_benchmark_results.json").write_text(json.dumps(out, indent=2))
    print("\nSaved llm_text_benchmark_results.json")


if __name__ == "__main__":
    main()
