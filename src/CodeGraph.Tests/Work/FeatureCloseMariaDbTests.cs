using System.Text.Json;
using CodeGraph.Models.Work;
using CodeGraph.Services.Work;
using Dapper;
using MySqlConnector;
using Shouldly;

namespace CodeGraph.Tests.Work;

/// <summary>
/// Closing a feature as no longer needed, and reopening it (CG-184): the close records who, when and
/// why, closes the unfinished items (complete ones stay complete) and tells their holders; a closed
/// feature takes no items and next_work hands none of its items out; reopening derives the status again.
/// </summary>
public sealed class FeatureCloseMariaDbTests(WorkDatabase db) : IClassFixture<WorkDatabase>
{
    private static string Key(JsonElement element) => element.GetProperty("key").GetString()!;

    /// <summary>A feature (E1) with items a (ready), b (ready) and c (complete).</summary>
    private async Task<(string Project, string Feature, Dictionary<string, string> Items)> NewFeatureAsync(string prefix)
    {
        var project = await db.NewProjectAsync(prefix);
        var plan = await db.CallAsync(WorkTools.CreateWork, new
        {
            project,
            idempotency_key = $"plan-{project}",
            plan = new
            {
                features = new[] { new { @ref = "f", title = "Not needed after all", requirements = new[] { new { id = "E1", text = "Something" } } } },
                items = new object[]
                {
                    new { @ref = "a", title = "Started", feature = "f", status = "ready", inherits = new[] { "E1" } },
                    new { @ref = "b", title = "Waiting", feature = "f", status = "ready" },
                    new { @ref = "c", title = "Done", feature = "f", status = "ready" }
                }
            }
        });
        var items = plan.GetProperty("items").EnumerateObject().ToDictionary(entry => entry.Name, entry => entry.Value.GetProperty("key").GetString()!);
        await db.UpdateAsync(items["c"], new { status = "complete" });
        return (project, plan.GetProperty("features").GetProperty("f").GetProperty("key").GetString()!, items);
    }

    private async Task<JsonElement> CloseAsync(string feature, string reason, string user = "alice") =>
        await db.UpdateAsync(feature, new { close = new { reason } }, user);

    [Fact]
    public async Task Closing_a_feature_records_why_closes_its_unfinished_items_keeps_complete_ones_and_tells_the_holder()
    {
        var (project, feature, items) = await NewFeatureAsync("FC");
        var holder = (await db.CallAsync(WorkTools.StartSession, new { project, harness = "codex" }, "michael")).GetProperty("session").GetProperty("id").GetString()!;
        var claimed = (await db.CallAsync(WorkTools.NextWork, new { project, session_id = holder }, "michael")).GetProperty("item");
        Key(claimed).ShouldBe(items["a"]);
        await db.CallAsync(WorkTools.UpdateWork, new
        {
            id = items["a"], expected_version = claimed.GetProperty("version").GetInt64(), session_id = holder, status = "in_progress",
            handoff = new { done = "Started.", next_action = "Finish." }
        }, "michael");
        var feedBefore = (await db.AllChangesAsync(project)).Count;

        var closed = await CloseAsync(feature, "Superseded by a different model.");

        closed.GetProperty("status").GetString().ShouldBe("closed");
        closed.GetProperty("closed_by").GetString().ShouldBe("alice");
        closed.GetProperty("close_reason").GetString().ShouldBe("Superseded by a different model.");
        closed.TryGetProperty("closed_at", out _).ShouldBeTrue();
        foreach (var key in new[] { items["a"], items["b"] })
            (await db.CallAsync(WorkTools.GetWork, new { id = key })).GetProperty("status").GetString().ShouldBe("closed");
        (await db.CallAsync(WorkTools.GetWork, new { id = items["c"] })).GetProperty("status").GetString().ShouldBe("complete");

        var started = await db.CallAsync(WorkTools.GetWork, new { id = items["a"] });
        started.TryGetProperty("claim", out _).ShouldBeFalse();
        started.GetProperty("attempts").EnumerateArray().Single().GetProperty("outcome").GetString().ShouldBe("superseded");
        started.GetProperty("comments").EnumerateArray().Last().GetProperty("body").GetString()!.ShouldContain("Superseded by a different model.");

        var briefing = await db.CallAsync(WorkTools.GetBriefing, new { session_id = holder }, "michael");
        var notice = briefing.GetProperty("notices").EnumerateArray().Single();
        (notice.GetProperty("kind").GetString(), notice.GetProperty("item").GetString(), notice.GetProperty("closed").GetBoolean())
            .ShouldBe(("changed_by_replan", items["a"], true));

        // One feed entry for the feature, one per item it closed.
        var feed = (await db.AllChangesAsync(project)).Skip(feedBefore).ToList();
        feed.Select(entry => entry.GetProperty("entity_key").GetString()).ShouldBe([feature, items["a"], items["b"]]);

        // get_work in full and find_work's summary row both read closed.
        (await db.CallAsync(WorkTools.GetWork, new { id = feature })).GetProperty("status").GetString().ShouldBe("closed");
        var row = (await db.CallAsync(WorkTools.FindWork, new { project, kind = "feature" })).GetProperty("items").EnumerateArray().Single();
        row.GetProperty("status").GetString().ShouldBe("closed");
    }

    [Fact]
    public async Task A_closed_feature_takes_no_items_is_not_replanned_and_next_work_hands_out_none_of_its_items()
    {
        var (project, feature, items) = await NewFeatureAsync("FG");
        var loose = Key(await db.NewItemAsync(project, "Elsewhere"));
        await CloseAsync(feature, "Not needed.");

        (await db.RefusedAsync(WorkTools.CreateWork, new { project, item = new { title = "Late", feature, status = "ready" } }))
            .Code.ShouldBe(WorkErrorCodes.InvalidArgument);
        var current = await db.CallAsync(WorkTools.GetWork, new { id = loose });
        (await db.RefusedAsync(WorkTools.UpdateWork, new { id = loose, expected_version = current.GetProperty("version").GetInt64(), feature }))
            .Code.ShouldBe(WorkErrorCodes.InvalidArgument);
        (await db.RefusedAsync(WorkTools.SyncPlan, new { feature, plan = new { items = new object[] { new { @ref = "a" } } } }))
            .Code.ShouldBe(WorkErrorCodes.InvalidArgument);

        // An item reopened by hand inside the closed feature is still never handed out.
        await db.UpdateAsync(items["b"], new { status = "ready" });
        (await db.CallAsync(WorkTools.NextWork, new { project, feature, marker = "run-1" }, "bob")).TryGetProperty("item", out var none).ShouldBeFalse(none.ToString());
        Key((await db.CallAsync(WorkTools.NextWork, new { project, marker = "run-2" }, "bob")).GetProperty("item")).ShouldBe(loose);
    }

    [Fact]
    public async Task Find_work_ready_leaves_out_items_of_a_closed_feature_and_detail_full_reads_it_closed()
    {
        var (project, feature, items) = await NewFeatureAsync("FW");
        await CloseAsync(feature, "Not needed.");
        await db.UpdateAsync(items["b"], new { status = "ready" });

        var ready = await db.CallAsync(WorkTools.FindWork, new { project, ready = true });
        ready.GetProperty("items").EnumerateArray().Select(Key).ShouldNotContain(items["b"]);
        var full = (await db.CallAsync(WorkTools.FindWork, new { project, kind = "feature", detail = "full" })).GetProperty("items").EnumerateArray().Single();
        (full.GetProperty("status").GetString(), full.GetProperty("close_reason").GetString()).ShouldBe(("closed", "Not needed."));
    }

    [Fact]
    public async Task A_re_plan_previewed_before_the_close_cannot_be_applied_after_it()
    {
        var (_, feature, _) = await NewFeatureAsync("FP");
        var preview = await db.CallAsync(WorkTools.SyncPlan, new { feature, plan = new { items = new object[] { new { @ref = "a" }, new { @ref = "b" }, new { @ref = "c" }, new { @ref = "d", title = "New" } } } });
        await CloseAsync(feature, "Not needed.");

        (await db.RefusedAsync(WorkTools.SyncPlan, new { confirm = preview.GetProperty("preview_token").GetString() }))
            .Code.ShouldBe(WorkErrorCodes.InvalidArgument);
    }

    [Fact]
    public async Task Reopening_a_feature_whose_requirements_a_complete_item_covers_reads_complete()
    {
        var (_, feature, items) = await NewFeatureAsync("FK");
        await db.UpdateAsync(items["c"], new { inherits = new[] { "E1" } });
        await CloseAsync(feature, "Not needed.");

        (await db.UpdateAsync(feature, new { reopen = true })).GetProperty("status").GetString().ShouldBe("complete");
    }

    [Fact]
    public async Task Reopening_derives_the_status_again_leaves_the_items_closed_and_takes_items_again()
    {
        var (project, feature, items) = await NewFeatureAsync("FR");
        await CloseAsync(feature, "Not needed.");

        var reopened = await db.UpdateAsync(feature, new { reopen = true }, "bob");

        reopened.GetProperty("status").GetString().ShouldBe("open");
        reopened.TryGetProperty("closed_by", out _).ShouldBeFalse();
        reopened.TryGetProperty("close_reason", out _).ShouldBeFalse();
        (await db.CallAsync(WorkTools.GetWork, new { id = items["a"] })).GetProperty("status").GetString().ShouldBe("closed");
        await db.CallAsync(WorkTools.CreateWork, new { project, item = new { title = "Back on", feature, status = "ready" } });
    }

    [Fact]
    public async Task Close_and_reopen_are_refused_when_they_change_nothing_or_contradict()
    {
        var (_, feature, _) = await NewFeatureAsync("FX");
        (await db.RefusedAsync(WorkTools.UpdateWork, new { id = feature, expected_version = 1, reopen = true })).Code.ShouldBe(WorkErrorCodes.InvalidArgument);
        (await db.RefusedAsync(WorkTools.UpdateWork, new { id = feature, expected_version = 1, close = new { reason = "x" }, reopen = true })).Code.ShouldBe(WorkErrorCodes.InvalidArgument);
        (await db.RefusedAsync(WorkTools.UpdateWork, new { id = feature, expected_version = 1, close = new { reason = "  " } })).Code.ShouldBe(WorkErrorCodes.InvalidArgument);
        await CloseAsync(feature, "Not needed.");
        var current = await db.CallAsync(WorkTools.GetWork, new { id = feature });
        (await db.RefusedAsync(WorkTools.UpdateWork, new { id = feature, expected_version = current.GetProperty("version").GetInt64(), close = new { reason = "Again." } }))
            .Code.ShouldBe(WorkErrorCodes.InvalidArgument);
    }

    [Fact]
    public async Task An_agent_can_close_a_feature()
    {
        var (_, feature, _) = await NewFeatureAsync("FA");
        var agent = await db.AgentAsync("claude-mac");
        var current = await db.CallAsync(WorkTools.GetWork, new { id = feature });

        var closed = await db.CallAsAsync(WorkTools.UpdateWork, new { id = feature, expected_version = current.GetProperty("version").GetInt64(), close = new { reason = "Duplicate." } }, agent);

        var view = closed.GetProperty("feature");
        (view.GetProperty("status").GetString(), view.GetProperty("closed_by").GetString()).ShouldBe(("closed", "claude-mac"));
    }

    [Fact]
    public async Task An_item_committed_while_the_close_waits_for_the_project_is_closed_with_the_feature()
    {
        var (project, feature, items) = await NewFeatureAsync("FR");
        await using var creator = new MySqlConnection(db.ConnectionString);
        await creator.OpenAsync();
        await using var transaction = await creator.BeginTransactionAsync();
        // Stands in for create_work: it holds the project row while it adds an item to the feature.
        await creator.ExecuteAsync("UPDATE work_projects SET version = version WHERE project_key = @project", new { project }, transaction);
        var close = CloseAsync(feature, "Not needed.");

        await using var observer = new MySqlConnection(db.ConnectionString);
        await observer.OpenAsync();
        var deadline = DateTime.UtcNow.AddSeconds(10);
        var waiting = false;
        while (!waiting && DateTime.UtcNow < deadline)
        {
            waiting = await observer.ExecuteScalarAsync<bool>(
                "SELECT EXISTS(SELECT 1 FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND INFO LIKE 'UPDATE work_projects SET version = version WHERE id%')");
            if (!waiting) await Task.Delay(10);
        }
        int number;
        try
        {
            waiting.ShouldBeTrue("the close must be waiting for the project lock");
            var copied = int.Parse(items["b"][(items["b"].LastIndexOf('-') + 1)..]);
            await creator.ExecuteAsync(
                "CREATE TEMPORARY TABLE race_item AS SELECT i.* FROM work_items i JOIN work_projects p ON p.id = i.project_id WHERE p.project_key = @project AND i.number = @copied",
                new { project, copied }, transaction);
            number = await creator.ExecuteScalarAsync<int>(
                "SELECT MAX(i.number) + 1 FROM work_items i JOIN work_projects p ON p.id = i.project_id WHERE p.project_key = @project", new { project }, transaction);
            await creator.ExecuteAsync("UPDATE race_item SET id = UUID(), number = @number, plan_ref = NULL, title = 'Added while closing'", new { number }, transaction);
            var columns = string.Join(", ", await creator.QueryAsync<string>(
                "SELECT CONCAT('`', COLUMN_NAME, '`') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'work_items' " +
                "AND EXTRA NOT LIKE '%GENERATED%' ORDER BY ORDINAL_POSITION", transaction: transaction));
            await creator.ExecuteAsync($"INSERT INTO work_items ({columns}) SELECT {columns} FROM race_item", transaction: transaction);
            await creator.ExecuteAsync("DROP TEMPORARY TABLE race_item", transaction: transaction);
        }
        finally { await transaction.CommitAsync(); }

        (await close.WaitAsync(TimeSpan.FromSeconds(10))).GetProperty("status").GetString().ShouldBe("closed");
        var added = await db.CallAsync(WorkTools.GetWork, new { id = $"{project}-{number}" });
        added.GetProperty("status").GetString().ShouldBe("closed");
        added.GetProperty("comments").EnumerateArray().Last().GetProperty("body").GetString()!.ShouldContain("Not needed.");
    }

    [Fact]
    public async Task A_claim_committed_while_the_close_waits_for_the_item_is_released_and_its_holder_told()
    {
        var (project, feature, items) = await NewFeatureAsync("FQ");
        var holder = (await db.CallAsync(WorkTools.StartSession, new { project, harness = "codex" }, "michael")).GetProperty("session").GetProperty("id").GetString()!;
        var number = int.Parse(items["a"][(items["a"].LastIndexOf('-') + 1)..]);
        await using var claimer = new MySqlConnection(db.ConnectionString);
        await claimer.OpenAsync();
        await using var transaction = await claimer.BeginTransactionAsync();
        // Stands in for a claim in flight: it holds item a's row until it commits the claim.
        const string Item = "id = (SELECT id FROM (SELECT i.id FROM work_items i JOIN work_projects p ON p.id = i.project_id WHERE p.project_key = @project AND i.number = @number) a)";
        await claimer.ExecuteAsync($"UPDATE work_items SET version = version WHERE {Item}", new { project, number }, transaction);
        var close = CloseAsync(feature, "Dropped.");

        await using var observer = new MySqlConnection(db.ConnectionString);
        await observer.OpenAsync();
        var deadline = DateTime.UtcNow.AddSeconds(10);
        var waiting = false;
        while (!waiting && DateTime.UtcNow < deadline)
        {
            waiting = await observer.ExecuteScalarAsync<bool>(
                "SELECT EXISTS(SELECT 1 FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND INFO LIKE 'SELECT i.id FROM work_items i WHERE i.feature_id%')");
            if (!waiting) await Task.Delay(10);
        }
        try
        {
            waiting.ShouldBeTrue("the close must be waiting for the item locks");
            await claimer.ExecuteAsync(
                $"UPDATE work_items SET claim_holder = 'michael', claim_holder_kind = 'agent', claim_marker = @holder, claim_session_id = @holder, " +
                $"claimed_at = UTC_TIMESTAMP(6), claim_expires_at = '2999-01-01' WHERE {Item}", new { project, number, holder }, transaction);
        }
        finally { await transaction.CommitAsync(); }

        (await close.WaitAsync(TimeSpan.FromSeconds(10))).GetProperty("status").GetString().ShouldBe("closed");
        var item = await db.CallAsync(WorkTools.GetWork, new { id = items["a"] });
        item.GetProperty("status").GetString().ShouldBe("closed");
        item.TryGetProperty("claim", out _).ShouldBeFalse();
        var notice = (await db.CallAsync(WorkTools.GetBriefing, new { session_id = holder }, "michael")).GetProperty("notices").EnumerateArray().Single();
        (notice.GetProperty("kind").GetString(), notice.GetProperty("item").GetString()).ShouldBe(("changed_by_replan", items["a"]));
    }
}
