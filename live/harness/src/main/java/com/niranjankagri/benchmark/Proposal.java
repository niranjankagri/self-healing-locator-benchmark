package com.niranjankagri.benchmark;

import java.util.List;

/**
 * What Healenium answered for one lookup, in the format of {@code datasets/healenium/extended-proposals.json}.
 *
 * @param status      {@code healed}, {@code not-healed} (nothing scored above score-cap) or {@code error}
 * @param healedTo    the new locator as Selenium prints it
 * @param elementPath position of the healed element in the document, to compare it with the expected element later
 */
public record Proposal(
        String lookupId,
        String status,
        String healedTo,
        Double score,
        Double runnerUp,
        List<Candidate> candidates,
        String elementPath,
        String error) {

    /** One element Healenium considered, best first. */
    public record Candidate(double score, String element) {
    }

    static Proposal notHealed(String lookupId) {
        return new Proposal(lookupId, "not-healed", null, null, null, List.of(), null, null);
    }

    static Proposal error(String lookupId, String message) {
        return new Proposal(lookupId, "error", null, null, null, List.of(), null, message);
    }
}
