# Prompt links

A prompt link opens 456code with a prompt ready to send. Use one to share a prompt on social
media, or to put a one-click fix in a pull request comment.

A link never runs anything. It opens a draft. You read the prompt, then press Send. A link cannot
change your permission mode, branch, or worktree. Your own defaults apply.

## Write a link

```
code456-thin://new?prompt=Rate%20my%20swearing
code456-thin://new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5
code456-thin://new?pr=owner/name/123&prompt=Fix%20the%20failing%20check
```

These open in the desktop app. The same `/new?…` path opens in a browser on the address of
your own 456code server.

| Parameter  | Meaning                                                                       |
| ---------- | ----------------------------------------------------------------------------- |
| `prompt`   | The prompt. Required, except on pull request links. At most 8,000 characters. |
| `repo`     | A repository, as `owner/name` on GitHub, or a repository URL.                 |
| `provider` | A provider such as `codex` or `claude`.                                       |
| `model`    | A model of that provider, by its id or name.                                  |
| `pr`       | A pull request, as `owner/name/123` on GitHub, or a pull request URL.         |

Encode the prompt for a URL. In JavaScript, use `encodeURIComponent`.

## Open a link

- **No `repo`**: the draft opens without a project, on the machine you used last.
- **`repo`**: the draft opens in your most recently used project for that repository. A fork
  counts only for its own owner. When you do not have the repository, choose **Clone** or **Use
  without project**.
- **`provider` and `model`**: used when you have that provider set up. Otherwise your default
  model is used, and 456code tells you.
- **`pr`**: opens the thread linked to that pull request on any connected machine, with the prompt
  in its composer. When no thread is linked, the draft goes on the pull request branch in a new
  worktree. 456code checks the code out only after you confirm, because the checkout runs your
  setup script on it.

`repo` and `pr` URLs work on any source control host 456code supports, such as GitLab or Bitbucket
Cloud. Links to other hosts are refused, and a repository off GitHub is always shown with its host.

A thread link with a prompt, such as `code456-thin://threads/<environment>/<thread>?prompt=…`,
puts the prompt in that thread's composer. If you already typed a draft there, 456code asks
before it replaces it.

456code removes characters you cannot see, such as zero-width and hidden tag characters, because
they can hide instructions for the agent. When a prompt had them, 456code warns you that it may be
malicious.

## Share a thread

**Copy thread** copies a link to the thread in its environment. A thread link in a message opens the thread in 456code. The client needs access to that environment.
