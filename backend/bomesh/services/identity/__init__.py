"""Identity services (``api_design.md`` §3, ``auth_contract.md``).

Services, one per resource: :class:`~.users.UserService` (``users``),
:class:`~.preferences.UserPreferencesService` (``users/{user}/preferences``),
:class:`~.sessions.SessionService` (``sessions``) and
:class:`~.password_reset.PasswordResetService`. Authentication building blocks:
:mod:`.auth` (credential checks), :mod:`.access_session` and :mod:`.jwt_tokens`
(bearer sessions), :mod:`.identity_store`, :mod:`.passwords`, :mod:`.google`,
:mod:`.reset_tokens` and :mod:`.password_reset_mail`.
"""
