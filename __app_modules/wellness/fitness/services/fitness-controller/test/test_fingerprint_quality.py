import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'src'))

import fingerprint_quality as q  # noqa: E402


def scorer(table):
    """score(probe, other) from a symmetric table keyed on sample labels; default 5."""
    return lambda a, b: table.get((a, b), table.get((b, a), 5))


def agree(*names, score=80):
    return {(a, b): score for a in names for b in names if a < b}


class ConsistentCore(unittest.TestCase):
    def test_keeps_samples_that_two_others_corroborate_and_drops_the_stray(self):
        score = scorer(agree('a', 'b', 'c', 'd', 'e'))
        self.assertEqual(q.consistent_core(['a', 'stray', 'b', 'c', 'd', 'e'], score), ['a', 'b', 'c', 'd', 'e'])

    def test_a_chain_that_only_agrees_once_is_not_a_core(self):
        score = scorer({('a', 'b'): 90, ('b', 'c'): 90})
        self.assertEqual(q.consistent_core(['a', 'b', 'c'], score), [])


class TemplateQuality(unittest.TestCase):
    def test_every_sample_corroborated_is_strong(self):
        score = scorer(agree('a', 'b', 'c', 'd', 'e'))
        self.assertEqual(q.template_quality(['a', 'b', 'c', 'd', 'e'], score), {'passed': 5, 'total': 5, 'grade': 'strong'})

    def test_three_of_five_is_fair(self):
        score = scorer(agree('a', 'b', 'c'))
        self.assertEqual(q.template_quality(['a', 'b', 'c', 'd', 'e'], score), {'passed': 3, 'total': 5, 'grade': 'fair'})

    def test_nothing_agreeing_is_weak(self):
        self.assertEqual(q.template_quality(['a', 'b', 'c', 'd', 'e'], scorer({})), {'passed': 0, 'total': 5, 'grade': 'weak'})


class Rank(unittest.TestCase):
    def test_orders_by_best_sample_score_not_by_gallery_order(self):
        score = scorer({('p', 'x1'): 41, ('p', 'y2'): 120})
        ranked = q.rank('p', [('first', ['x1']), ('second', ['y1', 'y2'])], score)
        self.assertEqual(ranked, [{'uuid': 'second', 'score': 120}, {'uuid': 'first', 'score': 41}])


class Collision(unittest.TestCase):
    def test_names_the_other_print_a_new_enrollment_resembles(self):
        score = scorer({('n2', 'o1'): 41})
        self.assertEqual(q.collision(['n1', 'n2'], [('other', ['o1'])], score), {'uuid': 'other', 'score': 41})

    def test_none_when_nothing_reaches_the_threshold(self):
        self.assertIsNone(q.collision(['n1'], [('other', ['o1'])], scorer({('n1', 'o1'): 39})))


class Enrollment(unittest.TestCase):
    def run_enroll(self, captures, others=(), table=None):
        feed = iter(captures)
        said = []
        result = q.enroll(lambda: next(feed, None), list(others), scorer(table or {}), said.append)
        return result, said

    def test_saves_only_the_agreeing_scans_after_two_confirming_touches(self):
        good = ['a', 'b', 'c', 'd', 'e']
        result, _ = self.run_enroll(['a', 'junk', 'b', 'c', 'd', 'e', 'f', 'g'], table=agree(*good, 'f', 'g'))
        self.assertEqual(result['samples'], good)

    def test_gives_up_when_the_scans_never_agree(self):
        result, _ = self.run_enroll([f's{i}' for i in range(40)])
        self.assertEqual(result, {'reason': 'low-quality'})

    def test_rejects_a_print_whose_confirming_touches_do_not_match(self):
        result, _ = self.run_enroll(['a', 'b', 'c', 'd', 'e', 'x1', 'x2', 'x3', 'x4', 'x5'], table=agree('a', 'b', 'c', 'd', 'e'))
        self.assertEqual(result, {'reason': 'unconfirmed'})

    def test_rejects_a_print_that_resembles_someone_elses(self):
        table = agree('a', 'b', 'c', 'd', 'e', 'f', 'g')
        table[('c', 'o1')] = 41
        result, _ = self.run_enroll(list('abcdefg'), others=[('other', ['o1'])], table=table)
        self.assertEqual(result, {'reason': 'duplicate', 'matchedUuid': 'other'})


if __name__ == '__main__':
    unittest.main()
