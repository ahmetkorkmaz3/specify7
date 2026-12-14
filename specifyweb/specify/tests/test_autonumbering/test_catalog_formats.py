from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from specifyweb.specify.utils.uiformatters import get_catalognumber_format


NUMERIC = '<external>CatalogNumberUIFieldFormatter</external>'
STRING = '<external>CatalogNumberStringUIFieldFormatter</external>'
PREFIXED = '<field type="constant" value="HERP-" size="5"/><field type="numeric" size="9" inc="true"/>'


def definitions(primary, alternative=''):
    extra = f'<alternative>{alternative}</alternative>' if alternative else ''
    return f"""<formats>
      <format name="test" class="CollectionObject" fieldname="catalogNumber">{primary}{extra}</format>
      <format name="CatalogNumberString">{STRING}</format>
    </formats>""", 'text/xml', None


class CatalogFormats(TestCase):
    @patch('specifyweb.specify.utils.uiformatters.get_app_resource', return_value=definitions(NUMERIC))
    def test_string_override_disables_numeric_inheritance(self, resource):
        collection = SimpleNamespace(catalognumformatname='test')
        self.assertIsNone(get_catalognumber_format(collection, 'CatalogNumberString', None))
        self.assertEqual(get_catalognumber_format(collection, None, None).value(), '#########')
        self.assertEqual(get_catalognumber_format(collection, 'missing', None).value(), '#########')

    @patch('specifyweb.specify.utils.uiformatters.get_app_resource')
    def test_numeric_exports_require_exclusively_numeric_definitions(self, resource):
        from specifyweb.specify.utils.uiformatters import all_numeric_catnum_formats
        types = []
        collection = SimpleNamespace(catalognumformatname='test', cotypes=SimpleNamespace(all=lambda: types))
        resource.return_value = definitions(NUMERIC)
        self.assertTrue(all_numeric_catnum_formats(collection))
        types.append(SimpleNamespace(catalognumberformatname='CatalogNumberString'))
        self.assertFalse(all_numeric_catnum_formats(collection))
        types.clear()
        resource.return_value = definitions(NUMERIC, PREFIXED)
        self.assertFalse(all_numeric_catnum_formats(collection))
