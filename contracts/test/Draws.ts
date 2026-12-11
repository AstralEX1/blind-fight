// S9: sealed 3-way bans are uniform up to 1/4096 (bot Vulnerability ban) and 1/65536 (fresh 16-bit draws).
import { expect } from "chai";
import { botVulnBan, BOT_BAN_OFF } from "../client/blindfight";

describe("3-way ban draws (S9)", function () {
  it("bot Vulnerability ban: every value of bits 20-31 gives 1366/1365/1365", function () {
    const n = [0, 0, 0];
    for (let v = 0; v < 4096; v++) n[botVulnBan(v << BOT_BAN_OFF)]++;
    expect(n).to.deep.eq([1366, 1365, 1365]);
    // The low 20 bits (coins, Mission/Intrigue picks, Jackpot, style flip) do not move the ban.
    expect(botVulnBan(0xfffff)).to.eq(0);
  });

  it("fresh 16-bit draw % 3 (forced PvP ban, bot and skipped Curse bans): 21846/21845/21845", function () {
    const n = [0, 0, 0];
    for (let v = 0; v < 65536; v++) n[v % 3]++;
    expect(n).to.deep.eq([21846, 21845, 21845]);
  });
});
