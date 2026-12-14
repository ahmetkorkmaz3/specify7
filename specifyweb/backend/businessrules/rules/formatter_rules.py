from xml.etree import ElementTree

from specifyweb.backend.businessrules.orm_signal_handler import orm_signal_handler
from specifyweb.specify.utils.uiformatters import read_formatter, validate_formats


@orm_signal_handler('pre_save', 'Spappresourcedata')
def check_formatter_definitions(resource):
    if not resource.data or b'<alternative' not in bytes(resource.data):
        return
    if getattr(resource.spappresource, 'name', None) != 'UIFormatters':
        return
    for node in ElementTree.fromstring(resource.data).iter('format'):
        if node.find('alternative') is not None:
            formatter = read_formatter(node)
            if formatter is not None:
                validate_formats(formatter)
