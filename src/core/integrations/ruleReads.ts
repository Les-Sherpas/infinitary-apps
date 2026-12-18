import type { IntegrationGroupRule, IntegrationPlaceKeep, IntegrationSettingsStore } from "./store";

/**
 * The rule files a view of one connection's actions reads, each at most
 * once however many actions it draws: an MCP server can list hundreds, and
 * reading and parsing every file again for each action held the app's main
 * thread past the freeze line on each Settings rule click. A view is built
 * in one synchronous turn with no write in it, so one read gives what many
 * would; a write is followed by a new view with new reads.
 */
export class RuleReads {
  private approvalsRead: Record<string, Record<string, string>> | undefined;
  private groupsRead: Record<string, IntegrationGroupRule> | undefined;
  private keepsRead: Record<string, IntegrationPlaceKeep[]> | undefined;
  // `chosenAsks` answers undefined for an unreadable file, so whether it was read is kept apart.
  private chosenRead: { value: Record<string, string[]> | undefined } | undefined;

  constructor(private readonly store: IntegrationSettingsStore) {}

  approvals(): Record<string, Record<string, string>> {
    this.approvalsRead ??= this.store.approvals();
    return this.approvalsRead;
  }

  groupRules(): Record<string, IntegrationGroupRule> {
    this.groupsRead ??= this.store.groupRules();
    return this.groupsRead;
  }

  placeKeeps(): Record<string, IntegrationPlaceKeep[]> {
    this.keepsRead ??= this.store.placeKeeps();
    return this.keepsRead;
  }

  chosenAsks(): Record<string, string[]> | undefined {
    this.chosenRead ??= { value: this.store.chosenAsks() };
    return this.chosenRead.value;
  }
}
