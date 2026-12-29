package com.niranjankagri.benchmark;

import com.epam.healenium.SelfHealingEngine;
import com.epam.healenium.model.Context;
import com.epam.healenium.model.HealedElement;
import com.epam.healenium.model.HealingResult;
import com.epam.healenium.model.SelectorImitatorDto;
import com.epam.healenium.service.HealingService;
import com.epam.healenium.treecomparing.Node;
import com.epam.healenium.treecomparing.Scored;
import org.openqa.selenium.JavascriptExecutor;
import org.openqa.selenium.WebElement;

import java.util.List;
import java.util.stream.Collectors;

/**
 * Healenium's own healing, unchanged; this class only writes down the ranking behind each proposal. Adapted from
 * {@code GuardedHealingService} and {@code Candidate} of healenium-self-healing-tests (MIT), without the guard:
 * the benchmark wants every proposal, also the ones a policy would stop.
 */
class RecordingHealingService extends HealingService {

    private static final int MAX_CANDIDATES = 5;
    private static final int TEXT_LIMIT = 30;
    private static final String PATH = """
            const parts = [];
            for (let e = arguments[0]; e; e = e.parentElement) {
              const index = e.parentElement ? [...e.parentElement.children].indexOf(e) + 1 : 1;
              parts.unshift(e.tagName.toLowerCase() + ':nth-child(' + index + ')');
            }
            return parts.join(' > ');""";

    private Proposal last;

    RecordingHealingService(SelfHealingEngine engine) {
        super(engine.getConfig(), engine.getWebDriver());
    }

    /** Forgets the previous lookup; call before each one. */
    void reset() {
        last = null;
    }

    /** The proposal of the lookup since {@link #reset()}, or {@code null} when nothing scored above score-cap. */
    Proposal last(String lookupId) {
        return last == null ? null : new Proposal(lookupId, last.status(), last.healedTo(), last.score(),
                last.runnerUp(), last.candidates(), last.elementPath(), null);
    }

    @Override
    public void findNewLocations(List<Node> paths, Node destination, Context context, SelfHealingEngine engine) {
        int before = context.getHealingResults().size();
        super.findNewLocations(paths, destination, context, engine);
        if (context.getHealingResults().size() == before) {
            return;
        }
        HealingResult proposed = context.getHealingResults().getLast();
        List<Scored<Node>> ranked = proposed.getTargetNodes();
        HealedElement chosen = proposed.getHealedElements().getFirst();
        // Healenium asks the selector-imitator for the final locator later; the same calls give the same answer now
        engine.replaceHealedElementLocator(
                engine.getClient().imitate(new SelectorImitatorDto(ranked.getFirst().getValue(), context.getUserLocator())),
                ranked.getFirst().getScore(), chosen);
        last = new Proposal("", "healed", chosen.getScored().getValue().toString(), ranked.getFirst().getScore(),
                ranked.size() > 1 ? ranked.get(1).getScore() : null,
                ranked.stream().limit(MAX_CANDIDATES)
                        .map(s -> new Proposal.Candidate(s.getScore(), describe(s.getValue()))).toList(),
                path(chosen.getElement()), null);
    }

    private String path(WebElement element) {
        return (String) ((JavascriptExecutor) driver).executeScript(PATH, element);
    }

    /** For example {@code li [2] > button.btn-reorder [3] "Reorder"}: tag, id, classes, position and text. */
    private static String describe(Node node) {
        StringBuilder text = new StringBuilder();
        Node parent = node.getParent();
        if (parent != null && parent.getTag() != null) {
            text.append(parent.getTag());
            if (parent.getIndex() != null) {
                text.append(" [").append(parent.getIndex() + 1).append(']');
            }
            text.append(" > ");
        }
        text.append(node.getTag());
        if (node.getId() != null && !node.getId().isBlank()) {
            text.append('#').append(node.getId());
        }
        if (node.getClasses() != null) {
            text.append(node.getClasses().stream().sorted().map(c -> "." + c).collect(Collectors.joining()));
        }
        if (node.getIndex() != null) {
            text.append(" [").append(node.getIndex() + 1).append(']');
        }
        String inner = node.getInnerText() == null ? "" : node.getInnerText().strip().replaceAll("\\s+", " ");
        if (!inner.isEmpty()) {
            text.append(" \"").append(inner, 0, Math.min(TEXT_LIMIT, inner.length()))
                    .append(inner.length() > TEXT_LIMIT ? "..." : "").append('"');
        }
        return text.toString();
    }
}
