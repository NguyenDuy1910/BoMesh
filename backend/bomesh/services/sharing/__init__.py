"""Links: what a conversation or an artifact shows outside its workspace.

The Share resource (create, change, revoke, resolve) is
``bomesh.services.workspaces.shares``; it uses, from here:

- :class:`~.links.ShareLinks`: the encrypted address of a link;
- :class:`~.content.SharedContentService`: takes what a link will show, and
  reads it for whoever opens the link.
"""
