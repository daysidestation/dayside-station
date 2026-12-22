"""Matching and enrollment rules for the fingerprint helper.

Pure: a sample is whatever the caller's `score(a, b)` accepts, so these rules
run in tests without a reader. libfprint on its own takes the FIRST template that
clears the threshold and saves whatever it captured at enrollment; both let a
weak or look-alike print through.
"""
MATCH_THRESHOLD = 40    # libfprint's bozorth3 default
CONFIRM_THRESHOLD = 50  # a just-enrolled print must beat the bar with room to spare
CORE_SIZE = 5           # agreeing scans a template is built from
CORROBORATION = 2       # other scans that must agree with each kept scan
MAX_CAPTURES = 15
CONFIRM_TOUCHES = 2
MAX_CONFIRM_ATTEMPTS = 5


def consistent_core(samples, score):
    """Drop the least corroborated scan until every one left has enough agreement."""
    core = list(samples)
    while core:
        support = [sum(1 for j, o in enumerate(core) if i != j and score(s, o) >= MATCH_THRESHOLD)
                   for i, s in enumerate(core)]
        worst = min(support)
        if worst >= CORROBORATION:
            return core
        del core[support.index(worst)]
    return []


def template_quality(samples, score):
    """How many of a template's scans another of its own scans would recognise."""
    total = len(samples)
    passed = sum(1 for i, s in enumerate(samples)
                 if any(i != j and score(s, o) >= MATCH_THRESHOLD for j, o in enumerate(samples)))
    grade = 'strong' if total and passed >= total - 1 else 'fair' if passed * 2 >= total and passed else 'weak'
    return {'passed': passed, 'total': total, 'grade': grade}


def rank(probe, gallery, score):
    """Every template's best score against the probe, highest first."""
    ranked = [{'uuid': uuid, 'score': max((score(probe, s) for s in samples), default=0)}
              for uuid, samples in gallery]
    return sorted(ranked, key=lambda r: -r['score'])


def collision(samples, others, score):
    """The other template these scans resemble enough to be mistaken for, or None."""
    worst = None
    for probe in samples:
        for hit in rank(probe, others, score)[:1]:
            if hit['score'] >= MATCH_THRESHOLD and (worst is None or hit['score'] > worst['score']):
                worst = hit
    return worst


def enroll(capture, others, score, say):
    """Collect agreeing scans, check them against everyone else, then prove them.

    `capture()` returns one scan, or None for an unreadable touch / no more input.
    Returns {'samples': [...]} or {'reason': ..., ['matchedUuid']}.
    """
    pool, core = [], []
    for _ in range(MAX_CAPTURES):
        sample = capture()
        if sample is not None:
            pool.append(sample)
            core = consistent_core(pool, score)
        say(f'capture {min(len(core), CORE_SIZE)}/{CORE_SIZE + CONFIRM_TOUCHES}')
        if len(core) >= CORE_SIZE:
            break
    if len(core) < CORE_SIZE:
        return {'reason': 'low-quality'}
    core = core[:CORE_SIZE]
    hit = collision(core, others, score)
    if hit:
        return {'reason': 'duplicate', 'matchedUuid': hit['uuid']}

    confirmed = 0
    for _ in range(MAX_CONFIRM_ATTEMPTS):
        sample = capture()
        if sample is None:
            continue
        hit = collision([sample], others, score)
        if hit:
            return {'reason': 'duplicate', 'matchedUuid': hit['uuid']}
        if max(score(sample, s) for s in core) >= CONFIRM_THRESHOLD:
            confirmed += 1
            say(f'capture {CORE_SIZE + confirmed}/{CORE_SIZE + CONFIRM_TOUCHES}')
            if confirmed >= CONFIRM_TOUCHES:
                return {'samples': core}
    return {'reason': 'unconfirmed'}
