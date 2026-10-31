import simpleGit from "simple-git";
import axios from "axios";

const git = simpleGit();

const getLocalCommitHash = async () => {
  return await git.revparse(["HEAD"]);
};

const getCurrentBranch = async () => {
  return (await git.branch()).current;
};

const checkForUpdates = async () => {
  const local = await getLocalCommitHash();
  const branch = await getCurrentBranch();
  const { data } = await axios.get(`https://api.github.com/repos/DemmyJay-99/Mellow-MD/compare/${local}...${branch}`);
  const commits = data.commits.map((c) => `* ${c.commit.message.split("\n")[0]}`);
  return {
    available: data.ahead_by > 0,
    commitLength: commits.length,
    commits: commits.join("\n"),
  };
};

export { getLocalCommitHash, checkForUpdates };
